
'use strict';
// Catalog of the HubSpot marketing emails of the builder journey, in stage order:
// invitation -> verification -> welcome -> credits -> (profile, in parallel) -> usage or
// inactivity -> content -> NPS. Each email lists its HubSpot ids: two versions (ES / EN) or a
// single one-off send (lang ''). Names and descriptions are bilingual so the browser can show
// either language. Ids only, no recipients. lib/connectors.js reads every id once per sync.
// lane: 'main' = the main path, 'branch' = the alternative to using credits, 'side' = parallel.

const ONE_OFF_NOV26 = Object.freeze({ es: 'Envío único · 26-nov', en: 'One-off send · Nov 26' });

const STAGES = Object.freeze([
  {
    key: 'invitation', order: 1, lane: 'main',
    title: { es: 'Invitación', en: 'Invitation' },
    goal: { es: 'Antes de inscribirse', en: 'Before signing up' },
    emails: [
      {
        key: 'invite_program', ids: [{ id: '414696860607', lang: '' }],
        name: { es: 'Invitación al programa', en: 'Program invitation' }, when: ONE_OFF_NOV26,
        audience: { es: 'Contactos que nunca se habían inscrito, incluidos los 5 de Soldife.', en: 'Contacts who had never signed up, including the 5 from Soldife.' },
      },
      {
        key: 'invite_uniandes', ids: [{ id: '414936795078', lang: '' }],
        name: { es: 'Invitación Uniandes', en: 'Uniandes invitation' }, when: ONE_OFF_NOV26,
        audience: { es: 'Los 11 de la visita a la Universidad de los Andes que dejaron correo.', en: 'The 11 people from the Universidad de los Andes visit who left their email.' },
      },
      {
        key: 'invite_no_account', ids: [{ id: '414696860604', lang: '' }],
        name: { es: 'Inscritos sin cuenta', en: 'Signed up, no account' }, when: ONE_OFF_NOV26,
        audience: { es: 'Llenaron el formulario viejo y nunca crearon cuenta.', en: 'Filled in the old form and never created an account.' },
      },
    ],
  },
  {
    key: 'verification', order: 2, lane: 'main',
    title: { es: 'Verificación', en: 'Verification' },
    goal: { es: 'Se inscribió y no puso el código', en: 'Signed up but did not enter the code' },
    emails: [
      {
        key: 'verify_once', ids: [{ id: '414696991726', lang: '' }],
        name: { es: 'Verificación · envío único', en: 'Verification · one-off send' }, when: ONE_OFF_NOV26,
        audience: { es: 'Los 7 que tenían la cuenta sin verificar.', en: 'The 7 people with an unverified account.' },
      },
      {
        key: 'verify_d1', ids: [{ id: '414696820669', lang: 'es' }, { id: '414696969203', lang: 'en' }],
        name: { es: 'Verificación día 1', en: 'Verification day 1' },
        when: { es: 'Automático · al día siguiente de inscribirse sin verificar', en: 'Automated · the day after signing up without verifying' },
        audience: { es: 'Inscritos que no pusieron el código.', en: 'People who signed up and did not enter the code.' },
      },
      {
        key: 'verify_d4', ids: [{ id: '414696860648', lang: 'es' }, { id: '414696860651', lang: 'en' }],
        name: { es: 'Verificación día 4', en: 'Verification day 4' },
        when: { es: 'Automático · día 4', en: 'Automated · day 4' },
        audience: { es: 'Último recordatorio si sigue sin verificar.', en: 'Last reminder if still unverified.' },
      },
    ],
  },
  {
    key: 'welcome', order: 3, lane: 'main',
    title: { es: 'Bienvenida', en: 'Welcome' },
    goal: { es: 'Verificó su cuenta', en: 'Verified the account' },
    emails: [
      {
        key: 'welcome_nov5', ids: [{ id: '405123918811', lang: 'es' }, { id: '405184457696', lang: 'en' }],
        name: { es: 'Bienvenida · envío del 5-nov', en: 'Welcome · Nov 5 send' },
        when: { es: 'Envío único · 5-nov', en: 'One-off send · Nov 5' },
        audience: { es: 'Los primeros inscritos.', en: 'The first people who signed up.' },
      },
      {
        key: 'welcome_v1', ids: [{ id: '405193366470', lang: 'es' }, { id: '405251840976', lang: 'en' }],
        name: { es: 'Bienvenida · hasta el 25-nov', en: 'Welcome · until Nov 25' },
        when: { es: 'Automático al verificar (versión anterior)', en: 'Automated on verification (previous version)' },
        audience: { es: 'Quien verificó su cuenta hasta el 25-nov.', en: 'People who verified their account until Nov 25.' },
      },
      {
        key: 'welcome_v2', ids: [{ id: '414696807392', lang: 'es' }, { id: '414696819678', lang: 'en' }],
        name: { es: 'Bienvenida · desde el 26-nov', en: 'Welcome · from Nov 26' },
        when: { es: 'Automático al verificar (versión nueva del equipo creativo)', en: 'Automated on verification (new creative-team version)' },
        audience: { es: 'Quien verifica su cuenta desde el 26-nov.', en: 'People who verify their account from Nov 26.' },
      },
    ],
  },
  {
    key: 'credits', order: 4, lane: 'main',
    title: { es: 'Créditos', en: 'Credits' },
    goal: { es: 'Carga de créditos y saldo bajo', en: 'Credit load and low balance' },
    emails: [
      {
        key: 'credits_loaded', ids: [{ id: '414696819681', lang: 'es' }, { id: '414696807395', lang: 'en' }],
        name: { es: 'Créditos cargados', en: 'Credits loaded' },
        when: { es: 'Cuando le cargan los créditos', en: 'When the credits are loaded' },
        audience: { es: 'Recibe los 1.500 créditos extra del programa.', en: 'Gets the 1,500 extra program credits.' },
      },
      {
        key: 'credits_low', ids: [{ id: '414696860645', lang: 'es' }, { id: '414696992710', lang: 'en' }],
        name: { es: 'Saldo bajo', en: 'Low balance' },
        when: { es: 'Cuando le quedan menos de 150 créditos', en: 'When fewer than 150 credits remain' },
        audience: { es: 'Builders que ya gastaron casi todo el saldo.', en: 'Builders who have spent almost all their balance.' },
      },
    ],
  },
  {
    key: 'profile', order: 5, lane: 'side',
    title: { es: 'Perfil', en: 'Profile' },
    goal: { es: 'Completa tu perfil', en: 'Complete your profile' },
    emails: [
      {
        key: 'profile', ids: [{ id: '414696893398', lang: 'es' }, { id: '414697019342', lang: 'en' }],
        name: { es: 'Completa tu perfil', en: 'Complete your profile' },
        when: { es: 'Dos días después de entrar', en: 'Two days after first sign-in' },
        audience: { es: 'Pide ciudad, WhatsApp y tipo de participante.', en: 'Asks for city, WhatsApp and participant type.' },
      },
    ],
  },
  {
    key: 'inactivity', order: 6, lane: 'branch',
    title: { es: 'Inactividad', en: 'Inactivity' },
    goal: { es: 'Tiene créditos y no los usa', en: 'Has credits and does not use them' },
    emails: [
      {
        key: 'inactive_d7', ids: [{ id: '414696819684', lang: 'es' }, { id: '414696819687', lang: 'en' }],
        name: { es: 'Inactividad día 7', en: 'Inactivity day 7' },
        when: { es: 'Día 7 sin usar créditos', en: 'Day 7 without using credits' },
        audience: { es: 'Tiene créditos y no los usa.', en: 'Has credits and does not use them.' },
      },
      {
        key: 'inactive_d10', ids: [{ id: '414696807398', lang: 'es' }, { id: '414696819690', lang: 'en' }],
        name: { es: 'Inactividad día 10', en: 'Inactivity day 10' },
        when: { es: 'Día 10 sin usar créditos', en: 'Day 10 without using credits' },
        audience: { es: 'Sigue sin usar sus créditos.', en: 'Still has not used the credits.' },
      },
      {
        key: 'inactive_d14', ids: [{ id: '414696807401', lang: 'es' }, { id: '414696819693', lang: 'en' }],
        name: { es: 'Inactividad día 14', en: 'Inactivity day 14' },
        when: { es: 'Día 14 sin usar créditos', en: 'Day 14 without using credits' },
        audience: { es: 'Último aviso; después llega un aviso al equipo para seguimiento personal.', en: 'Last notice; after it the team gets an alert for personal follow-up.' },
      },
    ],
  },
  {
    key: 'content', order: 7, lane: 'main',
    title: { es: 'Contenido', en: 'Content' },
    goal: { es: 'Ya usó créditos; le pedimos que publique', en: 'Used credits; asked to publish' },
    emails: [
      {
        key: 'content_d15', ids: [{ id: '414697019345', lang: 'es' }, { id: '414696893401', lang: 'en' }],
        name: { es: 'Contenido día 15', en: 'Content day 15' },
        when: { es: 'Día 15', en: 'Day 15' },
        audience: { es: 'Ya usó créditos; le pedimos que publique.', en: 'Already used credits; asked to publish.' },
      },
      {
        key: 'content_d25', ids: [{ id: '414696893404', lang: 'es' }, { id: '414696893407', lang: 'en' }],
        name: { es: 'Contenido día 25', en: 'Content day 25' },
        when: { es: 'Día 25', en: 'Day 25' },
        audience: { es: 'Segundo recordatorio para publicar.', en: 'Second reminder to publish.' },
      },
    ],
  },
  {
    key: 'nps', order: 8, lane: 'main',
    title: { es: 'Experiencia', en: 'Experience' },
    goal: { es: 'Encuesta NPS', en: 'NPS survey' },
    emails: [
      {
        key: 'nps', ids: [{ id: '414697019348', lang: 'es' }, { id: '414696893410', lang: 'en' }],
        name: { es: 'Encuesta NPS', en: 'NPS survey' },
        when: { es: 'Diez días después del primer uso de créditos', en: 'Ten days after the first credit use' },
        audience: { es: 'Builders que ya usaron créditos.', en: 'Builders who have used credits.' },
      },
    ],
  },
]);

// Every HubSpot email id of the journey, in catalog order.
function allIds() {
  return STAGES.flatMap((stage) => stage.emails.flatMap((email) => email.ids.map((v) => v.id)));
}

// The ids of one stage (for example 'invitation').
function stageIds(key) {
  const stage = STAGES.find((s) => s.key === key);
  return stage ? stage.emails.flatMap((email) => email.ids.map((v) => v.id)) : [];
}

module.exports = { STAGES, allIds, stageIds };
