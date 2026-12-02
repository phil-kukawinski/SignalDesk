// Spanish and French for the client review page, used when the client's brand kit sets "Language on
// client pages" to Español or Français. Text is swapped as the page draws, so the page's own code stays
// in English. French is Canadian French, addressing the client as "vous".
(() => {
  const ES_PHRASES = {
    'Content review': 'Revisión de contenido', 'Loading…': 'Cargando…', 'Your name': 'Tu nombre', 'So the team knows who reviewed': 'Para que el equipo sepa quién revisó',
    'Posts': 'Publicaciones', 'Results': 'Resultados', 'Send files': 'Enviar archivos', 'Loading upcoming posts…': 'Cargando las próximas publicaciones…',
    'Upcoming': 'Próximas', 'Approved': 'Aprobadas', 'Waiting for you': 'Esperan tu aprobación', 'Nothing approved yet. Posts you approve move here.': 'Aún no hay nada aprobado. Las publicaciones que apruebes aparecen aquí.', 'Everything is approved. Thank you! Approved posts are under Approved.': 'Todo está aprobado. ¡Gracias! Las publicaciones aprobadas están en Aprobadas.', 'Add these posts to my calendar': 'Agregar estas publicaciones a mi calendario',
    'Google Calendar, Outlook, or Apple Calendar. It stays up to date.': 'Google Calendar, Outlook o Apple Calendar. Se mantiene al día.',
    'Loading results…': 'Cargando resultados…', 'Send photos or videos for upcoming posts. They go straight to the team’s content library. Up to 10 files at a time, 50 MB each.': 'Envía fotos o videos para las próximas publicaciones. Llegan directo a la biblioteca de contenido del equipo. Hasta 10 archivos a la vez, de 50 MB cada uno.',
    'Choose photos or videos': 'Elegir fotos o videos', 'Note for the team': 'Nota para el equipo', '(optional)': '(opcional)', 'For example: for the fall launch posts': 'Por ejemplo: para las publicaciones del lanzamiento de otoño',
    'You approved': 'Aprobaste', 'Changes requested': 'Cambios solicitados', 'Waiting for your approval': 'Espera tu aprobación', 'Scheduled': 'Programada',
    'Nothing is waiting for your approval.': 'No hay nada esperando tu aprobación.', 'No upcoming posts right now. Check back later.': 'No hay publicaciones próximas por ahora. Vuelve más tarde.',
    'Untitled post': 'Publicación sin título', 'Comments or requested changes (optional for approval)': 'Comentarios o cambios solicitados (opcional para aprobar)',
    '✓ Approve': '✓ Aprobar', 'Request changes': 'Pedir cambios', 'Comment only': 'Solo comentar', 'Add your name at the top first.': 'Primero escribe tu nombre arriba.',
    'Approved. It’s now scheduled.': 'Aprobada. Ya está programada.', 'Approved. Thank you!': 'Aprobada. ¡Gracias!', 'Sent to the team. Thank you!': 'Enviado al equipo. ¡Gracias!',
    'Comment sent.': 'Comentario enviado.', 'Views': 'Vistas', 'Reached': 'Alcance', 'Engagements': 'Interacciones', 'Top posts': 'Mejores publicaciones', 'View the post': 'Ver la publicación',
    'Send up to 10 files at a time.': 'Envía hasta 10 archivos a la vez.', 'Getting ready…': 'Preparando…', 'Link incomplete': 'Enlace incompleto',
    'This review link is missing its code. Open the full link you were sent.': 'A este enlace de revisión le falta su código. Abre el enlace completo que te enviaron.',
    'Review unavailable': 'Revisión no disponible', 'Something went wrong. Try again.': 'Algo salió mal. Inténtalo de nuevo.', 'Comment': 'Comentario', 'Sections': 'Secciones',
    'Done reviewing?': '¿Terminaste de revisar?', 'Finalize your review and the team gets one email with everything you approved, asked to change, or commented on.': 'Finaliza tu revisión y el equipo recibirá un solo correo con todo lo que aprobaste, pediste cambiar o comentaste.',
    'Anything else for the team?': '¿Algo más para el equipo?', 'Finalize review': 'Finalizar revisión', 'Sent. The team got one email with your review. Thank you!': 'Enviado. El equipo recibió un correo con tu revisión. ¡Gracias!',
    'Review sent to the team. Thank you!': 'Revisión enviada al equipo. ¡Gracias!', 'Note from the team': 'Nota del equipo', 'Notes from the team': 'Notas del equipo', 'From the team': 'Del equipo', 'Email': 'Correo', 'Subject': 'Asunto', 'Preview text': 'Texto de vista previa', 'This email was just updated. Reload the page to see the new version.': 'Este correo se acaba de actualizar. Vuelve a cargar la página para ver la nueva versión.', 'Nothing new to send yet. Approve a post, ask for changes, or leave a comment first.': 'Todavía no hay nada nuevo que enviar. Primero aprueba una publicación, pide cambios o deja un comentario.'
  };
  const ES_PATTERNS = [
    [/^Yes, approve all (\d+)$/, 'Sí, aprobar las $1'], [/^Approve all (\d+)$/, 'Aprobar las $1'], [/^Approving… (\d+) of (\d+)$/, 'Aprobando… $1 de $2'],
    [/^Approved (\d+)\. Thank you!$/, '$1 aprobadas. ¡Gracias!'], [/^Approved (\d+)\. One is now scheduled\.$/, '$1 aprobadas. Una ya está programada.'], [/^Approved (\d+)\. (\d+) are now scheduled\.$/, '$1 aprobadas. $2 ya están programadas.'],
    [/^(.*?)(\d+) upcoming posts?(?: and (\d+) emails?)?( in the next 60 days)?(?:, (\d+) waiting for your approval)?\.(?: This link works until (.+)\.)?$/, (m, campaign, count, mail, next, waiting, until) => `${campaign}${count} ${count === '1' ? 'publicación próxima' : 'publicaciones próximas'}${mail ? ` y ${mail} ${mail === '1' ? 'correo' : 'correos'}` : ''}${next ? ' en los próximos 60 días' : ''}${waiting ? `, ${waiting} ${waiting === '1' ? 'espera' : 'esperan'} tu aprobación` : ''}.${until ? ` Este enlace funciona hasta el ${until}.` : ''}`],
    [/^The last (\d+) days on your connected accounts: (\d+) posts?\.$/, (m, days, count) => `Los últimos ${days} días en tus cuentas: ${count} ${count === '1' ? 'publicación' : 'publicaciones'}.`],
    [/^No posts in the last (\d+) days yet\.$/, 'Aún no hay publicaciones en los últimos $1 días.'], [/^(\d+) files? chosen: (.*)$/, '$1 elegidos: $2'],
    [/^Sending (\d+) of (\d+)…$/, 'Enviando $1 de $2…'], [/^Sent (\d+) files?\. Thank you!$/, '$1 enviados. ¡Gracias!'], [/^(.+) didn’t upload\. Try again\.$/, '$1 no se subió. Inténtalo de nuevo.'],
    [/^Content review from (.+)$/, 'Revisión de contenido de $1'], [/^(.+) · Content review$/, '$1 · Revisión de contenido'],
    [/^ approved(.*)$/s, ' aprobó$1'], [/^ asked for changes(.*)$/s, ' pidió cambios$1'], [/^ commented(.*)$/s, ' comentó$1'],
    [/^(.+) · (\d+) engagements$/, '$1 · $2 interacciones'],
    [/^(\d+) responses? so far\. Finalize when you’re done\.$/, (m, count) => `${count} ${count === '1' ? 'respuesta' : 'respuestas'} hasta ahora. Finaliza cuando termines.`]
  ];
  const FR_PHRASES = {
    'Content review': 'Révision du contenu', 'Loading…': 'Chargement…', 'Your name': 'Votre nom', 'So the team knows who reviewed': 'Pour que l’équipe sache qui a révisé',
    'Posts': 'Publications', 'Results': 'Résultats', 'Send files': 'Envoyer des fichiers', 'Loading upcoming posts…': 'Chargement des prochaines publications…',
    'Upcoming': 'À venir', 'Approved': 'Approuvées', 'Waiting for you': 'En attente de vous', 'Nothing approved yet. Posts you approve move here.': 'Rien n’est encore approuvé. Les publications que vous approuvez apparaissent ici.', 'Everything is approved. Thank you! Approved posts are under Approved.': 'Tout est approuvé. Merci! Les publications approuvées se trouvent sous Approuvées.', 'Add these posts to my calendar': 'Ajouter ces publications à mon calendrier',
    'Google Calendar, Outlook, or Apple Calendar. It stays up to date.': 'Google Agenda, Outlook ou Calendrier Apple. Il reste à jour.',
    'Loading results…': 'Chargement des résultats…', 'Send photos or videos for upcoming posts. They go straight to the team’s content library. Up to 10 files at a time, 50 MB each.': 'Envoyez des photos ou des vidéos pour les prochaines publications. Elles vont directement dans la bibliothèque de contenu de l’équipe. Jusqu’à 10 fichiers à la fois, 50 Mo chacun.',
    'Choose photos or videos': 'Choisir des photos ou des vidéos', 'Note for the team': 'Note pour l’équipe', '(optional)': '(facultatif)', 'For example: for the fall launch posts': 'Par exemple : pour les publications du lancement d’automne',
    'You approved': 'Vous avez approuvé', 'Changes requested': 'Modifications demandées', 'Waiting for your approval': 'En attente de votre approbation', 'Scheduled': 'Planifiée',
    'Nothing is waiting for your approval.': 'Rien n’attend votre approbation.', 'No upcoming posts right now. Check back later.': 'Aucune publication à venir pour le moment. Revenez plus tard.',
    'Untitled post': 'Publication sans titre', 'Comments or requested changes (optional for approval)': 'Commentaires ou modifications demandées (facultatif pour approuver)',
    '✓ Approve': '✓ Approuver', 'Request changes': 'Demander des modifications', 'Comment only': 'Commenter seulement', 'Add your name at the top first.': 'Inscrivez d’abord votre nom en haut.',
    'Approved. It’s now scheduled.': 'Approuvée. Elle est maintenant planifiée.', 'Approved. Thank you!': 'Approuvée. Merci!', 'Sent to the team. Thank you!': 'Envoyé à l’équipe. Merci!',
    'Comment sent.': 'Commentaire envoyé.', 'Views': 'Vues', 'Reached': 'Portée', 'Engagements': 'Interactions', 'Top posts': 'Meilleures publications', 'View the post': 'Voir la publication',
    'Send up to 10 files at a time.': 'Envoyez jusqu’à 10 fichiers à la fois.', 'Getting ready…': 'Préparation…', 'Link incomplete': 'Lien incomplet',
    'This review link is missing its code. Open the full link you were sent.': 'Il manque le code de ce lien de révision. Ouvrez le lien complet que vous avez reçu.',
    'Review unavailable': 'Révision non disponible', 'Something went wrong. Try again.': 'Une erreur s’est produite. Réessayez.', 'Comment': 'Commentaire', 'Sections': 'Sections',
    'Done reviewing?': 'Vous avez terminé?', 'Finalize your review and the team gets one email with everything you approved, asked to change, or commented on.': 'Finalisez votre révision et l’équipe recevra un seul courriel avec tout ce que vous avez approuvé, demandé de modifier ou commenté.',
    'Anything else for the team?': 'Autre chose pour l’équipe?', 'Finalize review': 'Finaliser la révision', 'Sent. The team got one email with your review. Thank you!': 'Envoyé. L’équipe a reçu un courriel avec votre révision. Merci!',
    'Review sent to the team. Thank you!': 'Révision envoyée à l’équipe. Merci!', 'Note from the team': 'Note de l’équipe', 'Notes from the team': 'Notes de l’équipe', 'From the team': 'De l’équipe', 'Email': 'Courriel', 'Subject': 'Objet', 'Preview text': 'Texte d’aperçu', 'This email was just updated. Reload the page to see the new version.': 'Ce courriel vient d’être modifié. Rechargez la page pour voir la nouvelle version.', 'Nothing new to send yet. Approve a post, ask for changes, or leave a comment first.': 'Rien de nouveau à envoyer pour l’instant. Approuvez une publication, demandez des modifications ou laissez un commentaire d’abord.'
  };
  const FR_PATTERNS = [
    [/^Yes, approve all (\d+)$/, 'Oui, approuver les $1'], [/^Approve all (\d+)$/, 'Tout approuver ($1)'], [/^Approving… (\d+) of (\d+)$/, 'Approbation… $1 sur $2'],
    [/^Approved (\d+)\. Thank you!$/, '$1 approuvées. Merci!'], [/^Approved (\d+)\. One is now scheduled\.$/, '$1 approuvées. Une est maintenant planifiée.'], [/^Approved (\d+)\. (\d+) are now scheduled\.$/, '$1 approuvées. $2 sont maintenant planifiées.'],
    [/^(.*?)(\d+) upcoming posts?(?: and (\d+) emails?)?( in the next 60 days)?(?:, (\d+) waiting for your approval)?\.(?: This link works until (.+)\.)?$/, (m, campaign, count, mail, next, waiting, until) => `${campaign}${count} ${count === '1' ? 'publication à venir' : 'publications à venir'}${mail ? ` et ${mail} ${mail === '1' ? 'courriel' : 'courriels'}` : ''}${next ? ' dans les 60 prochains jours' : ''}${waiting ? `, ${waiting} en attente de votre approbation` : ''}.${until ? ` Ce lien fonctionne jusqu’au ${until}.` : ''}`],
    [/^The last (\d+) days on your connected accounts: (\d+) posts?\.$/, (m, days, count) => `Les ${days} derniers jours sur vos comptes : ${count} ${count === '1' ? 'publication' : 'publications'}.`],
    [/^No posts in the last (\d+) days yet\.$/, 'Aucune publication dans les $1 derniers jours pour le moment.'], [/^(\d+) files? chosen: (.*)$/, (m, count, names) => `${count} ${count === '1' ? 'fichier choisi' : 'fichiers choisis'} : ${names}`],
    [/^Sending (\d+) of (\d+)…$/, 'Envoi $1 sur $2…'], [/^Sent (\d+) files?\. Thank you!$/, (m, count) => `${count} ${count === '1' ? 'fichier envoyé' : 'fichiers envoyés'}. Merci!`], [/^(.+) didn’t upload\. Try again\.$/, '$1 n’a pas été téléversé. Réessayez.'],
    [/^Content review from (.+)$/, 'Révision du contenu de $1'], [/^(.+) · Content review$/, '$1 · Révision du contenu'],
    [/^ approved(.*)$/s, ' a approuvé$1'], [/^ asked for changes(.*)$/s, ' a demandé des modifications$1'], [/^ commented(.*)$/s, ' a commenté$1'],
    [/^(.+) · (\d+) engagements$/, '$1 · $2 interactions'],
    [/^(\d+) responses? so far\. Finalize when you’re done\.$/, (m, count) => `${count} ${count === '1' ? 'réponse' : 'réponses'} jusqu’à maintenant. Finalisez quand vous avez terminé.`]
  ];
  const LANGUAGES = { es: { phrases: ES_PHRASES, patterns: ES_PATTERNS }, fr: { phrases: FR_PHRASES, patterns: FR_PATTERNS } };
  let active = null;
  function translateText(text) {
    const trimmed = text.trim();
    if (!trimmed || !active) return text;
    if (active.phrases[trimmed]) return text.replace(trimmed, active.phrases[trimmed]);
    for (const [pattern, replacement] of active.patterns) if (pattern.test(text)) return text.replace(pattern, replacement);
    return text;
  }
  function translate(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { const next = translateText(node.nodeValue); if (next !== node.nodeValue) node.nodeValue = next; }
    (root.querySelectorAll ? [root, ...root.querySelectorAll('[placeholder],[aria-label]')] : []).forEach((el) => ['placeholder', 'aria-label'].forEach((attr) => { const value = el.getAttribute?.(attr); if (value) { const next = translateText(value); if (next !== value) el.setAttribute(attr, next); } }));
  }
  let observer = null;
  window.reviewLanguage = (language) => {
    if (!LANGUAGES[language] || observer) return;
    active = LANGUAGES[language];
    document.documentElement.lang = language === 'fr' ? 'fr-CA' : language;
    translate(document.body);
    document.title = translateText(document.title);
    observer = new MutationObserver((records) => { for (const record of records) { if (record.type === 'characterData') { const next = translateText(record.target.nodeValue); if (next !== record.target.nodeValue) record.target.nodeValue = next; } else record.addedNodes.forEach((node) => (node.nodeType === 3 ? (node.nodeValue = translateText(node.nodeValue)) : node.nodeType === 1 && translate(node))); } });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  window.reviewTranslate = translateText;
})();
