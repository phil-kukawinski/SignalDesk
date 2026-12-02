// Turns an email's blocks into real email HTML: tables and inline styles, because Outlook and Gmail
// ignore most modern CSS. Also cleans a saved email, checks it before export, and swaps in each sending
// platform's codes (unsubscribe, first name). Shared by the browser, the review page, and the server.
/* global module */
(function (root) {
  const PLATFORMS = {
    mailchimp: { label: 'Mailchimp', unsubscribe: '*|UNSUB|*', firstName: '*|FNAME|*' },
    brevo: { label: 'Brevo', unsubscribe: '{{ unsubscribe }}', firstName: '{{ contact.FIRSTNAME }}' },
    resend: { label: 'Resend', unsubscribe: '{{{RESEND_UNSUBSCRIBE_URL}}}', firstName: '{{{contact.first_name|there}}}' },
    other: { label: 'Another platform', unsubscribe: '', firstName: '' }
  };
  const TYPES = ['header', 'heading', 'text', 'image', 'button', 'columns', 'divider', 'spacer'];
  const ALIGNS = ['left', 'center', 'right'];
  const MAX_BLOCKS = 60, MAX_HTML = 300000, CLIP_BYTES = 102000;
  const FONTS = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, Times, serif', modern: 'Verdana, Geneva, sans-serif' };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').slice(0, max);
  const color = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback);
  // Links must be web, email, or phone links; pictures must be https so they load for everyone.
  const link = (value) => { const url = String(value || '').trim().slice(0, 2000); return /^(https?:\/\/|mailto:|tel:)[^\s"'<>]+$/i.test(url) ? url : ''; };
  const picture = (value) => { const url = String(value || '').trim().slice(0, 2000); return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : ''; };
  // Black or white text, whichever reads better on a color.
  const onColor = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#101828' : '#ffffff'; };

  const side = (value) => ({ image: picture(value?.image), alt: text(value?.alt, 200), title: text(value?.title, 200), text: text(value?.text, 3000), label: text(value?.label, 80), url: text(value?.url, 2000).trim() });
  function cleanBlock(block) {
    if (!block || !TYPES.includes(block.type)) return null;
    const id = /^[\w-]{4,40}$/.test(String(block.id || '')) ? block.id : `b${Math.random().toString(36).slice(2, 10)}`;
    const align = ALIGNS.includes(block.align) ? block.align : 'left';
    switch (block.type) {
      case 'header': return { id, type: 'header', image: picture(block.image), text: text(block.text, 120), align: ALIGNS.includes(block.align) ? block.align : 'center' };
      case 'heading': return { id, type: 'heading', text: text(block.text, 300), align };
      case 'text': return { id, type: 'text', text: text(block.text, 10000), align };
      case 'image': return { id, type: 'image', image: picture(block.image), alt: text(block.alt, 200), url: text(block.url, 2000).trim() };
      case 'button': return { id, type: 'button', label: text(block.label, 80), url: text(block.url, 2000).trim(), align: ALIGNS.includes(block.align) ? block.align : 'center' };
      case 'columns': return { id, type: 'columns', left: side(block.left), right: side(block.right) };
      case 'spacer': return { id, type: 'spacer', size: Math.min(80, Math.max(8, Number(block.size) || 24)) };
      default: return { id, type: 'divider' };
    }
  }
  function cleanDoc(doc) {
    const theme = doc?.theme || {}, footer = doc?.footer || {};
    return {
      mode: doc?.mode === 'html' ? 'html' : 'blocks',
      html: text(doc?.html, MAX_HTML),
      blocks: (Array.isArray(doc?.blocks) ? doc.blocks : []).slice(0, MAX_BLOCKS).map(cleanBlock).filter(Boolean),
      theme: { background: color(theme.background, '#f2f4f7'), accent: color(theme.accent, '#0b5fdc'), font: FONTS[theme.font] ? theme.font : 'sans' },
      footer: { company: text(footer.company, 120), address: text(footer.address, 300) },
      unsubscribeCode: text(doc?.unsubscribeCode, 200).trim()
    };
  }

  // Text blocks: **bold**, *italic*, [a link](https://…), lines starting with "- ", and {{first_name}}.
  function inline(value, accent) {
    return esc(value)
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (all, label, url) => { const safe = link(url.replace(/&amp;/g, '&')); return safe ? `<a href="${esc(safe)}" style="color:${accent};text-decoration:underline">${label}</a>` : label; })
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  }
  function richText(value, accent) {
    return String(value || '').split(/\n{2,}/).filter((part) => part.trim()).map((part) => {
      const lines = part.split('\n');
      if (lines.every((line) => /^\s*[-•] /.test(line))) return `<ul style="margin:0 0 14px;padding-left:22px">${lines.map((line) => `<li style="margin:0 0 4px">${inline(line.replace(/^\s*[-•] /, ''), accent)}</li>`).join('')}</ul>`;
      return `<p style="margin:0 0 14px">${lines.map((line) => inline(line, accent)).join('<br>')}</p>`;
    }).join('');
  }
  function buttonHtml(label, url, accent, align) {
    const href = link(url);
    if (!label) return '';
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" style="margin:0 ${align === 'center' ? 'auto' : '0'} 14px"><tr><td bgcolor="${accent}" style="border-radius:6px;background:${accent}"><a href="${href ? esc(href) : '#'}" style="display:inline-block;padding:12px 24px;font-weight:bold;font-size:16px;line-height:20px;color:${onColor(accent)};text-decoration:none">${esc(label)}</a></td></tr></table>`;
  }
  function imageHtml(src, alt, url, width) {
    if (!src) return '';
    const img = `<img src="${esc(src)}" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0">`;
    const href = link(url);
    return href ? `<a href="${esc(href)}">${img}</a>` : img;
  }
  function sideHtml(value, accent) {
    return `${value.image ? `<div style="margin:0 0 12px">${imageHtml(value.image, value.alt, value.url, 260)}</div>` : ''}${value.title ? `<p style="margin:0 0 6px;font-size:18px;line-height:24px;font-weight:bold">${esc(value.title)}</p>` : ''}${richText(value.text, accent)}${buttonHtml(value.label, value.url, accent, 'left')}`;
  }
  function blockHtml(block, theme) {
    const row = (html, style = 'padding:8px 32px') => `<tr><td style="${style}">${html}</td></tr>`;
    const at = block.align || 'left';
    switch (block.type) {
      case 'header': return row(block.image ? `<img src="${esc(block.image)}" alt="${esc(block.text || 'Logo')}" height="56" style="display:inline-block;height:56px;width:auto;max-width:260px;border:0">` : `<span style="font-size:24px;line-height:30px;font-weight:bold">${esc(block.text)}</span>`, `padding:28px 32px 12px;text-align:${at}`);
      case 'heading': return row(`<h1 style="margin:0 0 8px;font-size:26px;line-height:32px;text-align:${at}">${inline(block.text, theme.accent)}</h1>`);
      case 'text': return row(richText(block.text, theme.accent), `padding:8px 32px;text-align:${at}`);
      case 'image': return row(imageHtml(block.image, block.alt, block.url, 600), 'padding:8px 0');
      case 'button': return row(buttonHtml(block.label, block.url, theme.accent, at), `padding:8px 32px;text-align:${at}`);
      // Two columns that stack on a phone.
      case 'columns': return `<tr><td style="padding:8px 24px;font-size:0"><!--[if mso]><table role="presentation" width="100%"><tr><td width="50%" valign="top"><![endif]--><div class="col" style="display:inline-block;width:50%;max-width:276px;vertical-align:top;font-size:16px;line-height:24px"><div style="padding:0 8px 8px">${sideHtml(block.left, theme.accent)}</div></div><!--[if mso]></td><td width="50%" valign="top"><![endif]--><div class="col" style="display:inline-block;width:50%;max-width:276px;vertical-align:top;font-size:16px;line-height:24px"><div style="padding:0 8px 8px">${sideHtml(block.right, theme.accent)}</div></div><!--[if mso]></td></tr></table><![endif]--></td></tr>`;
      case 'spacer': return `<tr><td height="${block.size}" style="height:${block.size}px;line-height:${block.size}px;font-size:0">&nbsp;</td></tr>`;
      default: return row('<div style="border-top:1px solid #e4e7ec;font-size:0;line-height:0">&nbsp;</div>', 'padding:12px 32px');
    }
  }
  // Pasted HTML: scripts, forms, embeds, and redirects are dropped. No email app runs them anyway.
  function cleanHtml(html) {
    return String(html || '')
      .replace(/<(script|iframe|object|embed|form|applet)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<\/?(script|iframe|object|embed|form|applet|base)\b[^>]*>/gi, '')
      .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*/gi, '$1=$2#');
  }
  function codesFor(doc, platform) {
    const base = PLATFORMS[platform] || PLATFORMS.other;
    return { unsubscribe: base.unsubscribe || doc.unsubscribeCode || '', firstName: base.firstName || '' };
  }
  // platform 'preview' shows sample values. Anything else gets that platform's own codes.
  function renderEmail(email, platform = 'preview') {
    const doc = cleanDoc(email?.doc), preview = platform === 'preview';
    const codes = preview ? { unsubscribe: '#', firstName: 'Alex' } : codesFor(doc, platform);
    const base = (html) => (!preview ? html : /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, (tag) => `${tag}<base target="_blank">`) : `<base target="_blank">${html}`);
    const fill = (html) => base(html).replace(/\{\{\s*first_name\s*\}\}/g, () => codes.firstName || 'there').replace(/\{\{\s*unsubscribe_url\s*\}\}/g, () => codes.unsubscribe);
    const preheader = text(email?.preheader, 200);
    const hidden = preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` : '';
    if (doc.mode === 'html') {
      const html = cleanHtml(doc.html);
      const withHidden = !hidden ? html : /<body\b[^>]*>/i.test(html) ? html.replace(/<body\b[^>]*>/i, (tag) => tag + hidden) : hidden + html;
      return fill(withHidden);
    }
    const unsubscribe = codes.unsubscribe ? `<a href="${preview ? '#' : codes.unsubscribe.replace(/["<>]/g, '')}" style="color:#667085;text-decoration:underline">Unsubscribe</a>` : '';
    const footer = `<tr><td style="padding:20px 32px 28px;text-align:center;font-size:12px;line-height:18px;color:#667085">${[esc(doc.footer.company), esc(doc.footer.address).replace(/\n/g, '<br>'), unsubscribe].filter(Boolean).join('<br>')}</td></tr>`;
    return fill(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(text(email?.subject, 200))}</title><style>@media (max-width:480px){.col{width:100%!important;max-width:100%!important}}</style></head><body style="margin:0;padding:0;background:${doc.theme.background}">${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${doc.theme.background}"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff;border-radius:8px;font-family:${FONTS[doc.theme.font]};font-size:16px;line-height:24px;color:#101828">${doc.blocks.map((block) => blockHtml(block, doc.theme)).join('')}${footer}</table></td></tr></table></body></html>`);
  }

  // What's wrong before it goes out. Errors block the export; warnings don't.
  function checkEmail(email, platform) {
    const doc = cleanDoc(email?.doc), errors = [], warnings = [];
    const subject = text(email?.subject, 300).trim();
    if (!subject) errors.push('Add a subject line.');
    else if (subject.length > 60) warnings.push('The subject is over 60 characters, so phones may cut it off.');
    if (!text(email?.preheader, 200).trim()) warnings.push('Add preview text. It shows next to the subject in the inbox.');
    if (doc.mode === 'html') {
      if (!doc.html.trim()) errors.push('Paste the email’s HTML.');
      const own = platform && platform !== 'other' ? PLATFORMS[platform]?.unsubscribe : doc.unsubscribeCode;
      if (platform && !/\{\{\s*unsubscribe_url\s*\}\}/.test(doc.html) && !(own && doc.html.includes(own))) errors.push('The HTML has no unsubscribe link. Put {{unsubscribe_url}} where the link should go.');
      if (platform === 'other' && /\{\{\s*unsubscribe_url\s*\}\}/.test(doc.html) && !doc.unsubscribeCode) errors.push('Add your platform’s unsubscribe code.');
    } else {
      if (!doc.blocks.some((block) => block.type !== 'divider' && block.type !== 'spacer')) errors.push('The email is empty. Add a block.');
      if (!doc.footer.address.trim()) errors.push('Add the sender’s mailing address. The law requires one in marketing emails.');
      if (platform === 'other' && !doc.unsubscribeCode) errors.push('Add your platform’s unsubscribe code.');
      for (const block of doc.blocks) {
        const sides = block.type === 'columns' ? [block.left, block.right] : [block];
        for (const part of sides) {
          if (part.label && !link(part.url)) errors.push(`The button “${part.label}” needs a full link, like https://example.com.`);
          if (block.type !== 'header' && part.image && !part.alt) warnings.push('A picture has no description. Some inboxes hide pictures until asked.');
          if (block.type === 'image' && part.url && !link(part.url)) errors.push('A picture’s link isn’t a full web address.');
        }
        if (block.type === 'image' && !block.image) errors.push('An image block has no picture.');
        if (block.type === 'button' && !block.label) errors.push('A button has no text.');
      }
    }
    if (new TextEncoder().encode(renderEmail(email, platform || 'preview')).length > CLIP_BYTES) warnings.push('This email is over 102 KB, so Gmail will cut off the end.');
    return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
  }

  const api = { PLATFORMS, TYPES, cleanDoc, renderEmail, checkEmail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, { EMAIL_PLATFORMS: PLATFORMS, cleanEmailDoc: cleanDoc, renderEmailHtml: renderEmail, checkEmail });
})(typeof window !== 'undefined' ? window : globalThis);
