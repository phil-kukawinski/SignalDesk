// The words in client reports (the report page, the PDF, and the monthly report email), in English and
// Spanish. A client's brand kit picks the language (Brand kit → Language on client pages). Shared by
// the browser and the server (api/_lib/notify.js, api/_lib/reports.js), so both say the same thing.
/* global module */
(function (root) {
  const MONTHS_ES = { January: 'enero', February: 'febrero', March: 'marzo', April: 'abril', May: 'mayo', June: 'junio', July: 'julio', August: 'agosto', September: 'septiembre', October: 'octubre', November: 'noviembre', December: 'diciembre' };
  // Metrics a network didn't report are null and show as "—".
  const plural = (n, one, many) => (n === null || n === undefined ? `— ${many}` : `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`);
  const WORDS = {
    en: {
      locale: 'en-US',
      title: (name, campaign) => `${name} ${campaign ? 'campaign' : 'social'} report`,
      campaign: 'Campaign', prepared: 'Prepared',
      kpi: { postCount: 'Posts published', views: 'Views', reach: 'Reach', engagements: 'Engagements', engagementRate: 'Engagement rate', likes: 'Likes', comments: 'Comments', shares: 'Shares', clicks: 'Clicks' },
      whatWorked: 'What worked', highlights: 'Highlights', topPosts: 'Top posts', posts: 'Posts', byNetwork: 'By network',
      date: 'Date', network: 'Network', post: 'Post', view: 'View',
      noPosts: 'No published posts in this period.', noCaption: '(no caption)',
      moreScheduled: (n) => `${n} more post${n === 1 ? ' is' : 's are'} scheduled in this period.`,
      same: 'Same as before', percent: (change) => `${change >= 0 ? '+' : ''}${change}% vs. before`, upFrom: (before) => `up from ${Number(before).toLocaleString('en-US')}`,
      points: (diff) => `${diff >= 0 ? '+' : ''}${diff} pts vs. before`, upDown: (up, amount, unit = '%') => `${up ? 'Up' : 'Down'} ${amount}${unit === '%' ? '%' : ' pts'} vs. before`,
      postCount: (n) => plural(n, 'post', 'posts'), viewsCount: (n) => plural(n, 'view', 'views'), engagementsCount: (n) => plural(n, 'engagement', 'engagements'),
      published: (n) => `${plural(n, 'post', 'posts')} published`, rate: (value) => `${value}% engagement rate`, overReach: 'more engagements than people reached',
      footnote: 'Engagement is likes, comments, shares, saves, and clicks unless a network reports its own total. Metrics a network doesn’t provide show as —.',
      emailFooter: 'Metrics come from each network and may change slightly as they update.', team: 'Your social media team',
      page: (index, count) => `Page ${index} of ${count}`,
      periodLabel: (label) => label
    },
    es: {
      locale: 'es',
      title: (name, campaign) => `Informe ${campaign ? 'de campaña' : 'de redes sociales'} de ${name}`,
      campaign: 'Campaña', prepared: 'Preparado el',
      kpi: { postCount: 'Publicaciones', views: 'Vistas', reach: 'Alcance', engagements: 'Interacciones', engagementRate: 'Tasa de interacción', likes: 'Me gusta', comments: 'Comentarios', shares: 'Compartidos', clicks: 'Clics' },
      whatWorked: 'Lo que funcionó', highlights: 'Lo más destacado', topPosts: 'Mejores publicaciones', posts: 'Publicaciones', byNetwork: 'Por red',
      date: 'Fecha', network: 'Red', post: 'Publicación', view: 'Ver',
      noPosts: 'No hubo publicaciones en este periodo.', noCaption: '(sin texto)',
      moreScheduled: (n) => (n === 1 ? 'Hay 1 publicación más programada en este periodo.' : `Hay ${n} publicaciones más programadas en este periodo.`),
      same: 'Igual que antes', percent: (change) => `${change >= 0 ? '+' : ''}${change}% frente al periodo anterior`, upFrom: (before) => `sube desde ${Number(before).toLocaleString('es')}`,
      points: (diff) => `${diff >= 0 ? '+' : ''}${diff} pts frente al periodo anterior`, upDown: (up, amount, unit = '%') => `${up ? 'Sube' : 'Baja'} ${amount}${unit === '%' ? '%' : ' pts'} frente al periodo anterior`,
      postCount: (n) => plural(n, 'publicación', 'publicaciones'), viewsCount: (n) => plural(n, 'vista', 'vistas'), engagementsCount: (n) => plural(n, 'interacción', 'interacciones'),
      published: (n) => `${plural(n, 'publicación', 'publicaciones')}`, rate: (value) => `${value}% de tasa de interacción`, overReach: 'más interacciones que personas alcanzadas',
      footnote: 'Las interacciones son me gusta, comentarios, compartidos, guardados y clics, salvo que una red dé su propio total. Las métricas que una red no ofrece aparecen como —.',
      emailFooter: 'Las métricas vienen de cada red y pueden cambiar un poco a medida que se actualizan.', team: 'Tu equipo de redes sociales',
      page: (index, count) => `Página ${index} de ${count}`,
      // "November 2026" → "noviembre de 2026"; "Last 30 days" → "Últimos 30 días"; "November 2026 to date" → "noviembre de 2026 hasta hoy".
      periodLabel: (label) => String(label || '')
        .replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/g, (m, month, year) => `${MONTHS_ES[month]} de ${year}`)
        .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, (m, month, day) => `${day} ${Object.values(MONTHS_ES)[['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(month)].slice(0, 3)}`)
        .replace(/ to date$/, ' hasta hoy').replace(/^Last (\d+) days$/, 'Últimos $1 días')
    }
  };
  function reportWords(language) { return WORDS[language === 'es' ? 'es' : 'en']; }
  if (typeof module !== 'undefined' && module.exports) module.exports = { reportWords };
  else root.reportWords = reportWords;
})(typeof window !== "undefined" ? window : globalThis);
