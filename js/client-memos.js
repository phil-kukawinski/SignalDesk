// Client memos: notes the team leaves on a client's review link. A memo is either pinned (no date: voice,
// design notes, questions) or dated, and a dated memo can repeat, for example "Schedule the eblast in
// Mailchimp" every other Thursday. Dated memos show among the posts on their date and can email the
// client a reminder. Shared by the browser and the server (api/review.js, api/_lib/reminders.js).
/* global module */
(function (root) {
  const REPEATS = ['none', 'weekly', 'every-other-week', 'monthly', 'monthly-weekday'];
  const REMINDS = ['none', 'day-before', 'same-day'];
  const DAY = 86400000;
  const MAX_TEXT = 1000;
  const parse = (value) => { const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '')); if (!match) return NaN; const time = Date.UTC(+match[1], +match[2] - 1, +match[3]); return new Date(time).toISOString().slice(0, 10) === match[0] ? time : NaN; };
  const iso = (time) => new Date(time).toISOString().slice(0, 10);
  const daysIn = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const ORDINALS = ['first', 'second', 'third', 'fourth', 'last'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // A memo as saved: trimmed text, a real date or none, a known repeat, and a reminder only on dated memos.
  function cleanMemo(memo) {
    const text = String(memo?.text || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT);
    if (!text) return null;
    const date = Number.isFinite(parse(memo.date)) ? memo.date : null;
    const repeat = date && REPEATS.includes(memo.repeat) ? memo.repeat : 'none';
    const until = date && repeat !== 'none' && Number.isFinite(parse(memo.until)) && parse(memo.until) >= parse(date) ? memo.until : null;
    const remind = date && REMINDS.includes(memo.remind) ? memo.remind : 'none';
    const id = /^[\w-]{6,64}$/.test(String(memo.id || '')) ? memo.id : `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return { id, text, date, repeat, until, remind };
  }

  // The dates ('YYYY-MM-DD') a memo falls on between two dates, inclusive.
  function memoOccurrences(memo, from, to, limit = 100) {
    const start = parse(memo?.date), first = parse(from), last = Math.min(parse(to), memo?.until ? parse(memo.until) : Infinity);
    if (!Number.isFinite(start) || !Number.isFinite(first) || !Number.isFinite(last) || last < start) return [];
    const out = [];
    const add = (time) => { if (time >= first && time <= last && time >= start && out.length < limit) out.push(iso(time)); };
    const repeat = memo.repeat || 'none';
    if (repeat === 'none') { add(start); return out; }
    if (repeat === 'weekly' || repeat === 'every-other-week') {
      const step = (repeat === 'weekly' ? 7 : 14) * DAY;
      for (let time = start + Math.max(0, Math.ceil((first - start) / step)) * step; time <= last && out.length < limit; time += step) add(time);
      return out;
    }
    const begin = new Date(start), day = begin.getUTCDate(), weekday = begin.getUTCDay(), nth = Math.ceil(day / 7);
    const from0 = new Date(Math.max(start, first));
    for (let year = from0.getUTCFullYear(), month = from0.getUTCMonth(); Date.UTC(year, month, 1) <= last && out.length < limit; month === 11 ? (year += 1, month = 0) : (month += 1)) {
      if (repeat === 'monthly') { add(Date.UTC(year, month, Math.min(day, daysIn(year, month)))); continue; }
      // The same weekday in the same week of the month ("second Tuesday"); a 5th week means the last one.
      const firstWeekday = (weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7 + 1;
      let date = firstWeekday + (Math.min(nth, 5) - 1) * 7;
      if (nth >= 5 || date > daysIn(year, month)) { date = firstWeekday; while (date + 7 <= daysIn(year, month)) date += 7; }
      add(Date.UTC(year, month, date));
    }
    return out;
  }

  // "Every other Thursday", "Monthly on the 4th", "Monthly on the second Tuesday", for the team's list.
  function describeRepeat(memo) {
    const start = parse(memo?.date);
    if (!Number.isFinite(start) || !memo.repeat || memo.repeat === 'none') return '';
    const date = new Date(start), weekday = WEEKDAYS[date.getUTCDay()], day = date.getUTCDate();
    const suffix = (n) => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
    const text = { weekly: `Every ${weekday}`, 'every-other-week': `Every other ${weekday}`, monthly: `Monthly on the ${day}${suffix(day)}`, 'monthly-weekday': `Monthly on the ${ORDINALS[Math.min(Math.ceil(day / 7), 5) - 1]} ${weekday}` }[memo.repeat] || '';
    return memo.until ? `${text}, until ${new Date(parse(memo.until)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}` : text;
  }

  // The reminder email, in the client's language.
  const EMAIL_WORDS = {
    en: { subject: (when) => `Reminder: ${when}`, heading: (when) => `A reminder for ${when}`, intro: (team) => `${team} left you this note.`, cta: 'Open your review page', footer: 'You get this because your team set a reminder on your review page.', locale: 'en-US' },
    es: { subject: (when) => `Recordatorio: ${when}`, heading: (when) => `Un recordatorio para el ${when}`, intro: (team) => `${team} te dejó esta nota.`, cta: 'Abrir tu página de revisión', footer: 'Recibes esto porque tu equipo programó un recordatorio en tu página de revisión.', locale: 'es' },
    fr: { subject: (when) => `Rappel : ${when}`, heading: (when) => `Un rappel pour le ${when}`, intro: (team) => `${team} vous a laissé cette note.`, cta: 'Ouvrir votre page de révision', footer: 'Vous recevez ce courriel parce que votre équipe a programmé un rappel sur votre page de révision.', locale: 'fr-CA' }
  };
  const memoEmailWords = (language) => EMAIL_WORDS[language] || EMAIL_WORDS.en;

  const api = { REPEATS, REMINDS, MAX_TEXT, cleanMemo, memoOccurrences, describeRepeat, memoEmailWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, { cleanMemo, memoOccurrences, describeRepeat });
})(typeof window !== 'undefined' ? window : globalThis);
