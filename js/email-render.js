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
  // Brand fonts. Web fonts load where the inbox allows it (Apple Mail, for one); others show the stand-in after it.
  const SANS = 'Arial, Helvetica, sans-serif', SERIF = 'Georgia, Times, serif';
  const FONTS = {
    sans: { label: 'Arial', css: SANS }, modern: { label: 'Verdana', css: 'Verdana, Geneva, sans-serif' }, serif: { label: 'Georgia', css: SERIF }, trebuchet: { label: 'Trebuchet', css: `'Trebuchet MS', ${SANS}` }, times: { label: 'Times', css: "'Times New Roman', Times, serif" },
    ...Object.fromEntries([['Inter'], ['Roboto'], ['Open Sans'], ['Lato'], ['Montserrat'], ['Poppins'], ['Nunito'], ['Raleway'], ['Work Sans'], ['DM Sans'], ['Source Sans 3'], ['Oswald'], ['Bebas Neue'], ['Playfair Display', 1], ['Merriweather', 1], ['Lora', 1], ['Libre Baskerville', 1], ['Cormorant Garamond', 1], ['EB Garamond', 1], ['Roboto Slab', 1], ['Pacifico'], ['Dancing Script']]
      .map(([name, serif]) => [name.toLowerCase().replace(/ /g, '-'), { label: name, web: name, css: `'${name}', ${serif ? SERIF : SANS}` }]))
  };
  // How an email is laid out. Each one changes the header, headings, buttons, corners, and footer.
  const STYLES = {
    classic: { label: 'Classic', about: 'Centered logo, white card, soft background', headerAlign: 'center', align: 'left', radius: 8, button: 6 },
    bold: { label: 'Bold', about: 'Big headline on your color, square buttons, dark footer', headerAlign: 'left', align: 'left', radius: 0, button: 0 },
    editorial: { label: 'Editorial', about: 'Like a magazine: roomy, thin lines, outlined buttons', headerAlign: 'center', align: 'left', radius: 0, button: 0 },
    friendly: { label: 'Friendly', about: 'Centered, rounded corners, pill buttons, tinted background', headerAlign: 'center', align: 'center', radius: 22, button: 999 },
    minimal: { label: 'Minimal', about: 'Plain and clean: small logo, color line on top', headerAlign: 'left', align: 'left', radius: 0, button: 4 }
  };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').slice(0, max);
  const color = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback);
  // Links must be web, email, or phone links; pictures must be https so they load for everyone.
  const link = (value) => { const url = String(value || '').trim().slice(0, 2000); return /^(https?:\/\/|mailto:|tel:)[^\s"'<>]+$/i.test(url) ? url : ''; };
  const picture = (value) => { const url = String(value || '').trim().slice(0, 2000); return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : ''; };
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (hex) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  // A brand color used for words on white, darkened just enough to read.
  function readable(hex) { let [r, g, b] = rgb(hex), out = hex; for (let i = 0; i < 12 && 1.05 / (luminance(out) + 0.05) < 4.5; i += 1) { [r, g, b] = [r, g, b].map((v) => Math.round(v * 0.86)); out = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`; } return out; }
  // A light wash of a color, for backgrounds.
  const tint = (hex, share) => `#${rgb(hex).map((v) => Math.round(255 - (255 - v) * share).toString(16).padStart(2, '0')).join('')}`;
  // The look a client's brand kit asks for.
  function brandTheme(brand, fallback) {
    const accent = color(brand?.colors?.[0], color(fallback, '#0b5fdc')), second = color(brand?.colors?.[1], '#101828'), style = STYLES[brand?.emailStyle] ? brand.emailStyle : 'classic';
    const body = FONTS[brand?.bodyFont] ? brand.bodyFont : 'sans';
    return { style, accent, second, font: body, headingFont: FONTS[brand?.headingFont] ? brand.headingFont : body, background: ['editorial', 'minimal'].includes(style) ? '#ffffff' : tint(accent, style === 'friendly' ? 0.14 : 0.07) };
  }
  // Black or white text, whichever reads better on a color.
  const onColor = (hex) => (1.05 / (luminance(hex) + 0.05) >= 4.5 ? '#ffffff' : '#101828');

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
      theme: { style: STYLES[theme.style] ? theme.style : 'classic', background: color(theme.background, '#f2f4f7'), accent: color(theme.accent, '#0b5fdc'), second: color(theme.second, '#101828'), font: FONTS[theme.font] ? theme.font : 'sans', headingFont: FONTS[theme.headingFont] ? theme.headingFont : FONTS[theme.font] ? theme.font : 'sans' },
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
  function buttonHtml(label, url, theme, align) {
    const href = link(url), accent = theme.accent, style = STYLES[theme.style], outline = theme.style === 'editorial', ink = outline ? readable(theme.second) : onColor(accent);
    if (!label) return '';
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" style="margin:0 ${align === 'center' ? 'auto' : '0'} 14px"><tr><td ${outline ? '' : `bgcolor="${accent}" `}style="border-radius:${style.button}px;${outline ? `border:1px solid ${ink}` : `background:${accent}`}"><a href="${href ? esc(href) : '#'}" style="display:inline-block;padding:${theme.style === 'bold' ? '16px 30px' : theme.style === 'friendly' ? '14px 30px' : '12px 24px'};font-weight:${outline ? 'normal' : 'bold'};font-size:16px;line-height:20px;${theme.style === 'bold' ? 'text-transform:uppercase;letter-spacing:1px;' : ''}color:${ink};text-decoration:none">${esc(label)}</a></td></tr></table>`;
  }
  function imageHtml(src, alt, url, width) {
    if (!src) return '';
    const img = `<img src="${esc(src)}" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0">`;
    const href = link(url);
    return href ? `<a href="${esc(href)}">${img}</a>` : img;
  }
  function sideHtml(value, theme) {
    const accent = readable(theme.accent);
    return `${value.image ? `<div style="margin:0 0 12px">${imageHtml(value.image, value.alt, value.url, 260)}</div>` : ''}${value.title ? `<p style="margin:0 0 6px;font-family:${FONTS[theme.headingFont].css};font-size:19px;line-height:25px;font-weight:bold;color:${headingColor(theme)}">${esc(value.title)}</p>` : ''}${richText(value.text, accent)}${buttonHtml(value.label, value.url, theme, 'left')}`;
  }
  const headingColor = (theme) => (theme.style === 'classic' && theme.second === '#101828' ? '#101828' : readable(theme.second));
  // `lead` marks the first heading, which some styles make the star.
  function blockHtml(block, theme, lead = false) {
    const accent = readable(theme.accent), face = `font-family:${FONTS[theme.headingFont].css};`, style = theme.style;
    const row = (html, style = 'padding:8px 32px') => `<tr><td style="${style}">${html}</td></tr>`;
    const at = block.align || 'left';
    switch (block.type) {
      case 'header': return row(block.image ? `<img src="${esc(block.image)}" alt="${esc(block.text || 'Logo')}" height="56" style="display:inline-block;height:56px;width:auto;max-width:260px;border:0">` : `<span style="${face}font-size:${style === 'minimal' ? 18 : 24}px;line-height:30px;font-weight:bold;color:${headingColor(theme)}${style === 'editorial' ? ';letter-spacing:2px;text-transform:uppercase' : ''}">${esc(block.text)}</span>`, `padding:${style === 'editorial' ? '36px 32px 20px' : '28px 32px 12px'};text-align:${at}${style === 'editorial' ? `;border-bottom:1px solid ${tint(theme.second, 0.3)}` : ''}`);
      case 'heading': {
        const size = lead ? { bold: 38, editorial: 36, friendly: 32, minimal: 26, classic: 28 }[style] : 22;
        // Bold puts the main headline on a band of the brand color.
        if (lead && style === 'bold') return `<tr><td bgcolor="${theme.accent}" style="padding:36px 32px;background:${theme.accent}"><h1 style="margin:0;${face}font-size:${size}px;line-height:${size + 6}px;text-align:${at};color:${onColor(theme.accent)}">${inline(block.text, onColor(theme.accent))}</h1></td></tr>`;
        return row(`<h1 style="margin:0 0 8px;${face}font-size:${size}px;line-height:${size + 7}px;font-weight:${style === 'editorial' ? 'normal' : 'bold'};text-align:${at};color:${headingColor(theme)}">${inline(block.text, accent)}</h1>`, lead ? `padding:${style === 'editorial' ? 28 : 16}px 32px 4px` : undefined);
      }
      case 'text': return row(richText(block.text, accent), `padding:8px 32px;text-align:${at}`);
      case 'image': return row(imageHtml(block.image, block.alt, block.url, 600), 'padding:8px 0');
      case 'button': return row(buttonHtml(block.label, block.url, theme, at), `padding:8px 32px;text-align:${at}`);
      // Two columns that stack on a phone.
      case 'columns': return `<tr><td style="padding:8px 24px;font-size:0"><!--[if mso]><table role="presentation" width="100%"><tr><td width="50%" valign="top"><![endif]--><div class="col" style="display:inline-block;width:50%;max-width:276px;vertical-align:top;font-size:16px;line-height:24px"><div style="padding:0 8px 8px">${sideHtml(block.left, theme)}</div></div><!--[if mso]></td><td width="50%" valign="top"><![endif]--><div class="col" style="display:inline-block;width:50%;max-width:276px;vertical-align:top;font-size:16px;line-height:24px"><div style="padding:0 8px 8px">${sideHtml(block.right, theme)}</div></div><!--[if mso]></td></tr></table><![endif]--></td></tr>`;
      case 'spacer': return `<tr><td height="${block.size}" style="height:${block.size}px;line-height:${block.size}px;font-size:0">&nbsp;</td></tr>`;
      default: return row(`<div style="border-top:${style === 'bold' ? `4px solid ${theme.accent}` : style === 'friendly' ? `2px dotted ${theme.accent}` : `1px solid ${tint(theme.second, 0.2)}`};font-size:0;line-height:0">&nbsp;</div>`, 'padding:12px 32px');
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
  // platform 'preview' shows sample values ('test' does too, for a test sent to someone's inbox). Anything else gets that platform's own codes.
  function renderEmail(email, platform = 'preview') {
    const doc = cleanDoc(email?.doc), preview = platform === 'preview' || platform === 'test';
    const codes = preview ? { unsubscribe: '#', firstName: 'Alex' } : codesFor(doc, platform);
    const base = (html) => (platform !== 'preview' ? html : /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, (tag) => `${tag}<base target="_blank">`) : `<base target="_blank">${html}`);
    const fill = (html) => base(html).replace(/\{\{\s*first_name\s*\}\}/g, () => codes.firstName || 'there').replace(/\{\{\s*unsubscribe_url\s*\}\}/g, () => codes.unsubscribe);
    const preheader = text(email?.preheader, 200);
    const hidden = preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` : '';
    if (doc.mode === 'html') {
      const html = cleanHtml(doc.html);
      const withHidden = !hidden ? html : /<body\b[^>]*>/i.test(html) ? html.replace(/<body\b[^>]*>/i, (tag) => tag + hidden) : hidden + html;
      return fill(withHidden);
    }
    const theme = doc.theme, style = STYLES[theme.style], dark = theme.style === 'bold', footInk = dark ? onColor(theme.second) : '#667085';
    const webFonts = [...new Set([theme.font, theme.headingFont].map((key) => FONTS[key].web).filter(Boolean))];
    const fontLink = webFonts.length ? `<!--[if !mso]><!--><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${webFonts.map((name) => `family=${name.replace(/ /g, '+')}${/Bebas|Pacifico/.test(name) ? '' : ':wght@400;700'}`).join('&amp;')}&amp;display=swap"><!--<![endif]-->` : '';
    const leadHeading = doc.blocks.find((block) => block.type === 'heading');
    const unsubscribe = codes.unsubscribe ? `<a href="${preview ? '#' : codes.unsubscribe.replace(/["<>]/g, '')}" style="color:${footInk};text-decoration:underline">Unsubscribe</a>` : '';
    const footer = `<tr><td ${dark ? `bgcolor="${theme.second}" ` : ''}style="padding:20px 32px 28px;text-align:${style.headerAlign};font-size:12px;line-height:18px;color:${footInk}${dark ? `;background:${theme.second}` : ''}">${[esc(doc.footer.company), esc(doc.footer.address).replace(/\n/g, '<br>'), unsubscribe].filter(Boolean).join('<br>')}</td></tr>`;
    return fill(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(text(email?.subject, 200))}</title>${fontLink}<style>@media (max-width:480px){.col{width:100%!important;max-width:100%!important}}</style></head><body style="margin:0;padding:0;background:${doc.theme.background}">${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${doc.theme.background}"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff;border-radius:${style.radius}px;${theme.style === 'minimal' ? `border-top:4px solid ${theme.accent};` : ''}font-family:${FONTS[theme.font].css};font-size:${theme.style === 'editorial' ? 17 : 16}px;line-height:24px;color:#101828">${doc.blocks.map((block) => blockHtml(block, theme, block === leadHeading)).join('')}${footer}</table></td></tr></table></body></html>`);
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

  const api = { PLATFORMS, TYPES, FONTS, STYLES, brandTheme, cleanDoc, renderEmail, checkEmail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, { EMAIL_PLATFORMS: PLATFORMS, EMAIL_FONTS: FONTS, EMAIL_STYLES: STYLES, emailBrandTheme: brandTheme, cleanEmailDoc: cleanDoc, renderEmailHtml: renderEmail, checkEmail });
})(typeof window !== 'undefined' ? window : globalThis);
