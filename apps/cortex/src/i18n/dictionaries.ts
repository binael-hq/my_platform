/**
 * Translation dictionaries (he default, en full parallel). The `he` object
 * defines the canonical shape; `en` must match it (typed as {@link Messages}).
 * Keys are addressed by dot-path (e.g. `t("home.allTab")`), type-checked via
 * {@link MessageKey}.
 */
import type { Locale } from "./config";
// Tool dictionaries are supplied by each tool and merged here under the tool's
// namespace (Standard §8: central i18n consumes tool keys). Keys become
// type-checked (e.g. t("inventory.name")).
import inventoryHe from "@/tools/inventory/i18n/he.json";
import inventoryEn from "@/tools/inventory/i18n/en.json";
import tasksHe from "@/tools/tasks/i18n/he.json";
import tasksEn from "@/tools/tasks/i18n/en.json";
import staffHe from "@/tools/staff/i18n/he.json";
import staffEn from "@/tools/staff/i18n/en.json";
import notesHe from "@/tools/notes/i18n/he.json";
import notesEn from "@/tools/notes/i18n/en.json";
import expensesHe from "@/tools/expenses/i18n/he.json";
import expensesEn from "@/tools/expenses/i18n/en.json";
import journalHe from "@/tools/journal/i18n/he.json";
import journalEn from "@/tools/journal/i18n/en.json";
import candidatesHe from "@/tools/candidates/i18n/he.json";
import candidatesEn from "@/tools/candidates/i18n/en.json";
import timeEntriesHe from "@/tools/time_entries/i18n/he.json";
import timeEntriesEn from "@/tools/time_entries/i18n/en.json";
import questionnaireHe from "@/tools/questionnaire/i18n/he.json";
import questionnaireEn from "@/tools/questionnaire/i18n/en.json";
import ordersHe from "@/tools/orders/i18n/he.json";
import ordersEn from "@/tools/orders/i18n/en.json";
import shiftsHe from "@/tools/shifts/i18n/he.json";
import shiftsEn from "@/tools/shifts/i18n/en.json";
import shoppingHe from "@/tools/shopping/i18n/he.json";
import shoppingEn from "@/tools/shopping/i18n/en.json";
import trainingHe from "@/tools/training/i18n/he.json";
import trainingEn from "@/tools/training/i18n/en.json";

const he = {
  login: {
    title: "כניסה ל-Cortex",
    subtitle: "התחבר כדי להמשיך",
    email: "אימייל",
    // The sign-in field takes a phone (an employee added without email, #48) or an email.
    identifier: "טלפון או אימייל",
    password: "סיסמה",
    submit: "כניסה",
    signingIn: "מתחבר…",
    // Error keys. NEVER render a raw error message from the server — map to one
    // of these. `invalidCredentials` is the 401 case (bad email/password: try
    // again). `notPermitted` is the 403 case (authenticated, but not allowed
    // through) — a different answer needing a different action, so it is never
    // collapsed into the 401 text. `notConfigured` means the app has no Supabase
    // env, which is an operator problem, not the user's.
    invalidCredentials: "הפרטים או הסיסמה שגויים",
    notPermitted: "החשבון מזוהה אך אינו מורשה להיכנס",
    notConfigured: "המערכת אינה מחוברת לשרת",
    failed: "הכניסה נכשלה, נסה שוב",
    // Surfaced above the form (small, non-intrusive) when /confirm bounces back
    // with ?error=expired — the recovery/OTP link was expired or already used.
    linkExpired: "הקישור פג תוקף או כבר נוצל. בקש קישור חדש ונסה שוב.",
    forgotLink: "שכחתי סיסמה?",
  },
  // Forgot-password screen. `sent` is shown after EVERY submit — whether or not
  // the address is registered — so the screen never reveals who has an account.
  forgotPassword: {
    title: "איפוס סיסמה",
    subtitle: "הזן את המייל שלך ונשלח אליו קישור לבחירת סיסמה חדשה",
    submit: "שלח לי קישור",
    sending: "שולח…",
    sent: "אם המייל רשום אצלנו, שלחנו אליו קישור",
    // A phone was typed: no mail can go to it. Same line for every number —
    // registered or not — so the screen never tells who has an account.
    phoneNoReset: "לא שולחים קישור לטלפון. מי שנכנס עם טלפון — פנה למנהל שלך.",
    backToLogin: "חזרה לכניסה",
    notConfigured: "המערכת אינה מחוברת לשרת",
  },
  // "My account" (inside the profile): change password + sign out. Same
  // never-render-raw rule: every error is one of these keys.
  account: {
    title: "החשבון שלי",
    email: "אימייל",
    phone: "טלפון",
    sectionPassword: "שינוי סיסמה",
    currentPassword: "סיסמה נוכחית",
    newPassword: "סיסמה חדשה",
    confirmPassword: "אימות סיסמה חדשה",
    submit: "עדכון סיסמה",
    saving: "מעדכן…",
    success: "הסיסמה עודכנה",
    mismatch: "הסיסמאות החדשות אינן תואמות",
    wrongCurrent: "הסיסמה הנוכחית שגויה",
    samePassword: "הסיסמה החדשה זהה לנוכחית",
    notConfigured: "המערכת אינה מחוברת לשרת",
    failed: "עדכון הסיסמה נכשל, נסה שוב",
    sectionSession: "התחברות",
  },
  // Set-password screen (the recovery link's destination, via /confirm). Same
  // never-render-raw rule as login: every error is one of these keys.
  // "Continue with Google" (ARCHITECTURE.md #49) — shown only when enabled.
  google: {
    continue: "המשך עם Google",
    failed: "החיבור ל-Google לא הצליח. נסה שוב, או בחר סיסמה.",
    mismatch: "חשבון ה-Google שבחרת שייך למייל אחר. בחר את חשבון ה-Google של המייל שלך, או בחר סיסמה.",
  },
  setPassword: {
    title: "בחירת סיסמה",
    subtitle: "בחר סיסמה חדשה כדי להמשיך",
    password: "סיסמה חדשה",
    confirm: "אימות סיסמה",
    submit: "שמירת סיסמה",
    saving: "שומר…",
    mismatch: "הסיסמאות אינן תואמות",
    notConfigured: "המערכת אינה מחוברת לשרת",
    failed: "שמירת הסיסמה נכשלה, נסה שוב",
    skipToAccount: "יש לי חשבון, דלג לחשבון",
  },
  // The ONE password rule (lib/password-rules.ts): the live checklist under every
  // new-password field, and the single "weak password" message on every screen.
  password: {
    minLength: "לפחות 8 תווים",
    upper: "אות גדולה באנגלית",
    lower: "אות קטנה באנגלית",
    digit: "ספרה",
    maxLength: "לא יותר מ-72 תווים",
    met: "(מתקיים)",
    notMet: "(עדיין לא)",
    weak: "הסיסמה חלשה מדי. היא צריכה לכלול לפחות 8 תווים, אות גדולה ואות קטנה באנגלית, וספרה.",
  },
  // /join — where a manager's first-login link (staff tool) lands. One button, so
  // a chat app's link preview can't use up the one-time link.
  join: {
    title: "ברוך הבא ל-Cortex",
    subtitle: "לחץ על המשך כדי להיכנס ולבחור סיסמה",
    continue: "המשך",
    continuing: "נכנס…",
    invalid: "הקישור לא תקין. בקש מהמנהל קישור חדש.",
    toLogin: "למסך הכניסה",
    signedInTitle: "כבר יש מישהו מחובר",
    signedInAs: "במכשיר הזה מחובר כרגע:",
    signedInHint: "הקישור לא נוצל. אם הקישור נשלח אליך, התנתק והמשך.",
    signOutAndContinue: "התנתק והמשך",
    signingOut: "מתנתק…",
    backToApp: "חזרה לאפליקציה",
  },
  // Self-service signup. Error keys ONLY for now (UI labels come later). Each maps
  // 1:1 from a `signUpWithNewOrganization` error key in @platform/auth, plus
  // `notConfigured` (admin client env missing) — same never-render-raw rule as login.
  signup: {
    title: "הרשמה ל-Cortex",
    subtitle: "צור חשבון חדש כדי להתחיל",
    displayName: "שם (לא חובה)",
    submit: "הרשמה",
    signingUp: "נרשם…",
    switchToSignup: "אין לך חשבון? הרשמה",
    switchToLogin: "כבר יש לך חשבון? כניסה",
    invalidEmail: "כתובת אימייל לא תקינה",
    invalidName: "יש להזין שם",
    invalidOrgName: "יש להזין שם ארגון",
    emailExists: "כתובת האימייל כבר רשומה",
    notConfigured: "המערכת אינה מחוברת לשרת",
    failed: "ההרשמה נכשלה, נסה שוב",
  },
  session: {
    noOrgTitle: "אין לך ארגון",
    noOrgHint: "החשבון שלך אינו משויך לאף ארגון. פנה למנהל המערכת כדי שיצרף אותך.",
    signOut: "יציאה",
    // Asked before every sign-out (#48). The phone-only variant: such an
    // account has no mailbox, so a forgotten password needs a manager's link.
    signOutConfirm:
      'בטוח? כדי להיכנס שוב תצטרך את הסיסמה. אם תשכח אותה, אפשר לאפס אותה דרך "שכחתי סיסמה?" במסך הכניסה.',
    signOutConfirmPhone:
      "בטוח? כדי להיכנס שוב תצטרך את הסיסמה. אם תשכח אותה, תצטרך לבקש קישור מהמנהל.",
  },
  // The (app) route-group error boundary. Calm and non-alarming by design —
  // never a crash dump; the technical error goes to the console only.
  error: {
    title: "משהו לא הסתדר",
    hint: "אירעה תקלה זמנית. אפשר פשוט לנסות שוב.",
    retry: "נסה שוב",
  },
  // The root 404 — a wrong address, not a failure; same calm register.
  notFound: {
    title: "הדף הזה לא נמצא",
    hint: "יכול להיות שהכתובת השתנתה או שהוקלדה בטעות.",
    action: "חזרה למסך הבית",
  },
  common: {
    close: "סגירה",
    search: "חיפוש",
    searchPlaceholder: "חיפוש...",
    send: "שליחה",
    mainNav: "ניווט ראשי",
    settings: "הגדרות",
    back: "חזרה",
    savedLocally: "ההעדפות נשמרות במכשיר זה",
    // The eye toggle on every password field (PasswordInput).
    showPassword: "הצג סיסמה",
    hidePassword: "הסתר סיסמה",
  },
  tabs: {
    home: "בית",
    catalog: "כל הכלים",
    ai: "עוזר ה-AI",
    comms: "צ'אט",
    profile: "פרופיל",
  },
  ai: {
    placeholder: "שאל את Cortex…",
    notConnected: "העוזר עדיין לא מחובר למנוע — זהו שלד בלבד.",
    mic: "הקלטה",
    attach: "צירוף",
    attachCamera: "מצלמה",
    attachPhotos: "תמונות",
    attachFiles: "קבצים",
    searchInChat: "חיפוש בשיחה",
    searchPlaceholder: "חיפוש בשיחה…",
    newChat: "שיחה חדשה",
    history: "היסטוריית שיחות",
    expand: "הרחבה",
    collapse: "כיווץ",
    copy: "העתקה",
    copied: "הועתק",
    deleteMessage: "מחיקה",
    rename: "שינוי שם",
    delete: "מחיקה",
  },
  urgency: {
    title: "מה דחוף היום",
    emptyTitle: "אין התראות דחופות כרגע",
    emptyHint: "דברים שדורשים תשומת לב יופיעו כאן.",
  },
  notifications: {
    title: "התראות",
    empty: "אין התראות עדיין",
    // DEV demo notification content (temporary — see useNotifications).
    inventoryTitle: "מוצרים חסרים במלאי",
    inventoryDesc: "6 מוצרים ירדו מתחת לסף ההזמנה מחדש.",
    calendarTitle: "פגישה בעוד שעתיים",
    calendarDesc: "פגישת צוות שבועית ב-14:00 באולם הישיבות.",
    expensesTitle: "חריגה מהתקציב החודשי",
    expensesDesc: "ההוצאות החודש עברו את התקציב ב-12%.",
    tasksTitle: "משימה שעברה את התאריך",
    tasksDesc: "‘הגשת דוח רבעוני’ הייתה אמורה להסתיים אתמול.",
    contactsTitle: "ליד חדש ממתין למענה",
    contactsDesc: "התקבלה פנייה חדשה מהאתר שטרם טופלה.",
  },
  // App display names (registry name keys) + catalog/chip action labels. Many are
  // TEMP stub apps today; the keys stay as tools become real.
  apps: {
    calendar: "יומן",
    tasks: "משימות",
    contacts: "אנשי קשר",
    expenses: "הוצאות",
    notes: "פתקים",
    invoices: "חשבוניות",
    crm: "לקוחות",
    employees: "עובדים",
    shifts: "משמרות",
    payroll: "שכר",
    suppliers: "ספקים",
    orders: "הזמנות",
    bookings: "תורים",
    projects: "פרויקטים",
    documents: "מסמכים",
    analytics: "אנליטיקה",
    marketing: "שיווק",
    support: "תמיכה",
    comingSoon: "בקרוב",
    unavailable: "לא זמין",
    adminOnly: "מנהל",
    remove: "הסרה",
    pin: "נעץ",
    unpin: "בטל נעיצה",
  },
  // Tool catalog category labels — one per ToolCategory (packages/cortex-core).
  // Keys only for now; consumed by the upcoming roles-management screen.
  categories: {
    people: "צוות וכוח אדם",
    productivity: "פרודוקטיביות",
    finance: "כספים",
    operations: "תפעול",
    personal: "אישי",
  },
  home: {
    appTabsLabel: "לשוניות כלים",
    allTab: "הכל",
    dashboardLabel: "לוח מחוונים",
    emptyInstalledTitle: "עדיין לא הוספת כלים",
    emptyInstalledHint: "הקש על + כדי להוסיף כלים ללוח שלך.",
  },
  catalog: {
    title: "כל הכלים",
    addToBar: "הוסף לשורת הכלים",
    removeFromBar: "הסר משורת הכלים",
  },
  comms: {
    title: "צ'אט",
    emptyTitle: "אין שיחות עדיין",
    emptyHint: "כאן תתנהל התקשורת עם הצוות והכלים.",
  },
  profile: {
    title: "פרופיל",
    // DEV placeholder identity — no auth yet; replace with the session user.
    name: "המשתמש",
    contactPlaceholder: "הוספת אימייל או טלפון",
    roleAdmin: "מנהל",
    roleMember: "חבר",
    // Status tags under the name (stage 1a). Shift positions are the manager's own
    // names, shown as typed — only "owner" is a translated key.
    statusOwner: "בעל מסעדה",
    // Edit profile (name only for now).
    editProfile: "עריכת פרופיל",
    nameLabel: "שם",
    namePlaceholder: "השם שיוצג באפליקציה",
    nameSave: "שמירה",
    nameSaving: "שומר…",
    nameInvalid: "יש להזין שם, עד 200 תווים",
    nameSaveFailed: "שמירת השם נכשלה, נסה שוב",
    nameNotConfigured: "המערכת אינה מחוברת לשרת",
    menu: "תפריט",
    changePhoto: "שינוי תמונה",
    // Profile photo (stage 1b). Error keys are fixed; never a raw storage message.
    avatarChoose: "בחירת תמונה",
    avatarRemove: "הסרת תמונה",
    avatarCancel: "ביטול",
    avatarWorking: "רגע…",
    avatarBadType: "אפשר להעלות רק תמונה (JPEG,‏ PNG או WebP)",
    avatarTooLarge: "התמונה גדולה מדי",
    avatarUploadFailed: "העלאת התמונה נכשלה, נסה שוב",
    avatarRemoveFailed: "הסרת התמונה נכשלה, נסה שוב",
    avatarNotConfigured: "המערכת אינה מחוברת לשרת",
    // Section headers
    sectionIdentity: "זהות",
    sectionData: "הנתונים שלי",
    sectionActivity: "פעילות",
    sectionSystem: "מערכת",
    sectionSession: "חשבון",
    // Row labels
    identityCard: "כרטיס ביקור",
    personalDetails: "פרטים אישיים",
    organizations: "ארגונים",
    appsSummary: "סיכום מהאפליקציות",
    documents: "מסמכים",
    recentActivity: "פעילות אחרונה",
    aiActivity: "מה ה-AI עשה",
    myAccount: "החשבון שלי",
    // Platform owners only (platform_admins) — the "ניהול מערכת" row.
    platformAdmin: "ניהול מערכת",
    // Create a new organization (next to the org switcher). Error keys map 1:1 from
    // createOrganizationForCurrentUser in @platform/auth; same never-render-raw rule.
    createOrgTitle: "צור ארגון חדש",
    createOrgPlaceholder: "שם הארגון החדש",
    createOrgSubmit: "צור ארגון",
    createOrgSubmitting: "יוצר…",
    createOrgInvalidName: "יש להזין שם ארגון",
    createOrgNotAllowed: "אינך מורשה ליצור ארגון",
    createOrgNameExists: "כבר יש לך ארגון בשם הזה",
    createOrgFailed: "יצירת הארגון נכשלה, נסה שוב",
    createOrgNotConfigured: "המערכת אינה מחוברת לשרת",
    hideOrg: "הסרת ארגון",
    hideOrgConfirm: "להסיר את הארגון הזה מהרשימה? אפשר לשחזר אותו בהמשך.",
    hideOrgNotAllowed: "אינך מורשה להסיר את הארגון הזה",
    hideOrgLastOrg: "אי אפשר להסיר את הארגון האחרון שלך",
    hideOrgHasMembers: "אי אפשר להסיר ארגון שיש בו חברים נוספים",
    hideOrgFailed: "הסרת הארגון נכשלה, נסה שוב",
    hideOrgNotConfigured: "המערכת אינה מחוברת לשרת",
    removeOrgConfirm:
      "להסיר את הארגון מהרשימה שלך? אם אתה היחיד בו — הוא יוסתר וניתן לשחזור. אם יש בו חברים נוספים — תעזוב אותו: תאבד גישה, ומה שיצרת נשאר בארגון.",
    leaveOrgLastOrg: "אי אפשר לעזוב את הארגון האחרון שלך",
    leaveOrgLastAdmin: "מנה מנהל נוסף לפני שתעזוב",
    leaveOrgFailed: "העזיבה נכשלה, נסה שוב",
  },
  platformAdmin: {
    title: "ניהול מערכת",
    tabUsers: "משתמשים ({count})",
    tabOrgs: "עסקים ({count})",
    searchPlaceholder: "חיפוש לפי שם, אימייל או עסק",
    noResults: "לא נמצאו תוצאות",
    registered: "נרשם",
    lastSignIn: "כניסה אחרונה",
    never: "עוד לא נכנס",
    noOrgs: "לא שייך לאף עסק",
    noMembers: "אין חברים בעסק",
    under: "תחת {name}",
    created: "נוצר {date}",
    memberCount: "{count} חברים",
    roleAdmin: "מנהל",
    roleMember: "עובד",
    noPasswordYet: "עוד לא בחר סיסמה",
    sendLink: "שלח קישור כניסה",
    linkNotEligible: "אי אפשר לשלוח קישור לחשבון הזה (כבר בחר סיסמה, שייך ליותר מעסק אחד, או מנהל). רענן את המסך.",
    linkFailed: "יצירת הקישור נכשלה, נסה שוב",
  },
  settings: {
    title: "הגדרות",
    language: "שפה",
    appearance: "נראות",
    version: "גרסה",
    languageHe: "עברית",
    languageEn: "English",
    // Theme names are product names (VS Code-inspired) — English in BOTH locales.
    themeAbyss: "Abyss",
    themeMidnight: "Midnight",
    themeSlate: "Slate",
    themeDawn: "Dawn",
    themeQuietLight: "Quiet Light",
    themeClay: "Clay",
    versionAbout:
      "Cortex הוא סופר-אפליקציה לניהול העסק שלך: כל הכלים שאתה צריך במקום אחד, עם עוזר AI שמחבר ביניהם.",
  },
  card: {
    // Business card (profile stage 2). Error keys are fixed; never a raw server message.
    title: "כרטיס ביקור",
    intro: "צור כרטיס ביקור עם קישור ו-QR, שכל אחד יכול לפתוח — גם בלי האפליקציה.",
    name: "שם",
    namePlaceholder: "השם שיופיע בכרטיס",
    role: "תפקיד או תחום",
    rolePlaceholder: "למשל: שף, ספק ירקות, צלם",
    phone: "טלפון",
    description: "תיאור קצר",
    descriptionPlaceholder: "כמה מילים עליך או על העסק",
    create: "יצירת כרטיס",
    save: "שמירה",
    saving: "שומר…",
    saved: "נשמר",
    nameInvalid: "יש להזין שם, עד 100 תווים",
    tooLong: "אחד השדות ארוך מדי",
    saveFailed: "שמירת הכרטיס נכשלה, נסה שוב",
    notConfigured: "המערכת אינה מחוברת לשרת",
    unavailable: "כרטיסי ביקור עוד לא זמינים. נסה שוב מאוחר יותר.",
    image: "תמונה או לוגו",
    imageChoose: "בחירת תמונה",
    imageRemove: "הסרת תמונה",
    working: "רגע…",
    imageBadType: "אפשר להעלות רק תמונה (JPEG,‏ PNG או WebP)",
    imageTooLarge: "התמונה גדולה מדי",
    imageFailed: "העלאת התמונה נכשלה, נסה שוב",
    imageRemoveFailed: "הסרת התמונה נכשלה, נסה שוב",
    share: "שיתוף",
    shareHint: "כל מי שיש לו את הקישור או סורק את הקוד רואה את הכרטיס.",
    copy: "העתקת קישור",
    copied: "הקישור הועתק",
    copyFailed: "ההעתקה נכשלה",
    shareButton: "שיתוף",
    qrLabel: "קוד QR לכרטיס הביקור",
    dangerZone: "מחיקה",
    delete: "מחיקת הכרטיס",
    deleteConfirm: "למחוק את כרטיס הביקור? הקישור וה-QR יפסיקו לעבוד.",
    deleteFailed: "מחיקת הכרטיס נכשלה, נסה שוב",
    publicUnavailable: "אי אפשר להציג את הכרטיס כרגע. נסה שוב מאוחר יותר.",
    joinHint: "גם אתה יכול לנהל את העסק שלך ב-Cortex.",
    join: "הצטרף לאפליקציה",
  },
  search: {
    hint: "התחל להקליד כדי לחפש",
    noResults: "לא נמצאו תוצאות",
    more: "עוד {count}",
  },
  inventory: inventoryHe,
  tasks: tasksHe,
  staff: staffHe,
  notes: notesHe,
  expenses: expensesHe,
  journal: journalHe,
  candidates: candidatesHe,
  time_entries: timeEntriesHe,
  questionnaire: questionnaireHe,
  orders: ordersHe,
  shifts: shiftsHe,
  shopping: shoppingHe,
  training: trainingHe,
} as const;

/** The canonical message shape (derived from `he`). */
export type Messages = {
  [K in keyof typeof he]: { [P in keyof (typeof he)[K]]: string };
};

const en: Messages = {
  login: {
    title: "Sign in to Cortex",
    subtitle: "Sign in to continue",
    email: "Email",
    identifier: "Phone or email",
    password: "Password",
    submit: "Sign in",
    signingIn: "Signing in…",
    invalidCredentials: "Incorrect details or password",
    notPermitted: "This account is recognised but is not allowed to sign in",
    notConfigured: "The app is not connected to a server",
    failed: "Sign-in failed, please try again",
    linkExpired: "That link has expired or was already used. Request a new one and try again.",
    forgotLink: "Forgot password?",
  },
  forgotPassword: {
    title: "Reset password",
    subtitle: "Enter your email and we'll send you a link to choose a new password",
    submit: "Send me a link",
    sending: "Sending…",
    sent: "If that email is registered with us, we've sent it a link",
    phoneNoReset: "We can't send a link to a phone. If you sign in with your phone, contact your manager.",
    backToLogin: "Back to sign in",
    notConfigured: "The app is not connected to a server",
  },
  account: {
    title: "My account",
    email: "Email",
    phone: "Phone",
    sectionPassword: "Change password",
    currentPassword: "Current password",
    newPassword: "New password",
    confirmPassword: "Confirm new password",
    submit: "Update password",
    saving: "Updating…",
    success: "Password updated",
    mismatch: "The new passwords don't match",
    wrongCurrent: "The current password is incorrect",
    samePassword: "The new password is the same as the current one",
    notConfigured: "The app is not connected to a server",
    failed: "Updating the password failed, please try again",
    sectionSession: "Session",
  },
  google: {
    continue: "Continue with Google",
    failed: "Connecting Google didn't work. Try again, or choose a password.",
    mismatch: "That Google account belongs to a different email. Pick the Google account for your email, or choose a password.",
  },
  setPassword: {
    title: "Choose a password",
    subtitle: "Set a new password to continue",
    password: "New password",
    confirm: "Confirm password",
    submit: "Save password",
    saving: "Saving…",
    mismatch: "The passwords don't match",
    notConfigured: "The app is not connected to a server",
    failed: "Saving the password failed, please try again",
    skipToAccount: "I already have an account — skip",
  },
  password: {
    minLength: "At least 8 characters",
    upper: "An uppercase English letter",
    lower: "A lowercase English letter",
    digit: "A digit",
    maxLength: "No more than 72 characters",
    met: "(met)",
    notMet: "(not yet)",
    weak: "The password is too weak. It needs at least 8 characters, an uppercase and a lowercase English letter, and a digit.",
  },
  join: {
    title: "Welcome to Cortex",
    subtitle: "Tap Continue to sign in and choose a password",
    continue: "Continue",
    continuing: "Signing in…",
    invalid: "This link is not valid. Ask your manager for a new one.",
    toLogin: "Go to sign in",
    signedInTitle: "Someone is already signed in",
    signedInAs: "Signed in on this device as:",
    signedInHint: "The link was not used. If it was sent to you, sign out and continue.",
    signOutAndContinue: "Sign out and continue",
    signingOut: "Signing out…",
    backToApp: "Back to the app",
  },
  signup: {
    title: "Sign up for Cortex",
    subtitle: "Create a new account to get started",
    displayName: "Name (optional)",
    submit: "Sign up",
    signingUp: "Signing up…",
    switchToSignup: "Don't have an account? Sign up",
    switchToLogin: "Already have an account? Sign in",
    invalidEmail: "Invalid email address",
    invalidName: "Please enter a name",
    invalidOrgName: "Please enter an organization name",
    emailExists: "That email is already registered",
    notConfigured: "The app is not connected to a server",
    failed: "Sign-up failed, please try again",
  },
  session: {
    noOrgTitle: "You have no organization",
    noOrgHint:
      "Your account isn't attached to any organization. Ask an administrator to add you to one.",
    signOut: "Sign out",
    signOutConfirm:
      'Are you sure? To sign in again you will need your password. If you forget it, you can reset it with "Forgot password?" on the sign-in screen.',
    signOutConfirmPhone:
      "Are you sure? To sign in again you will need your password. If you forget it, you will need to ask your manager for a link.",
  },
  error: {
    title: "Something didn't go as planned",
    hint: "A temporary hiccup. Just try again.",
    retry: "Try again",
  },
  notFound: {
    title: "This page wasn't found",
    hint: "The address may have changed or been mistyped.",
    action: "Back to home",
  },
  common: {
    close: "Close",
    search: "Search",
    searchPlaceholder: "Search...",
    send: "Send",
    mainNav: "Main navigation",
    settings: "Settings",
    back: "Back",
    savedLocally: "Preferences are saved on this device",
    showPassword: "Show password",
    hidePassword: "Hide password",
  },
  tabs: {
    home: "Home",
    catalog: "All tools",
    ai: "AI assistant",
    comms: "Chat",
    profile: "Profile",
  },
  ai: {
    placeholder: "Ask Cortex…",
    notConnected: "The assistant isn't connected to an engine yet — this is a shell only.",
    mic: "Record",
    attach: "Attach",
    attachCamera: "Camera",
    attachPhotos: "Photos",
    attachFiles: "Files",
    searchInChat: "Search in chat",
    searchPlaceholder: "Search in chat…",
    newChat: "New chat",
    history: "Conversation history",
    expand: "Expand",
    collapse: "Collapse",
    copy: "Copy",
    copied: "Copied",
    deleteMessage: "Delete",
    rename: "Rename",
    delete: "Delete",
  },
  urgency: {
    title: "What's urgent today",
    emptyTitle: "Nothing urgent right now",
    emptyHint: "Things that need your attention will appear here.",
  },
  notifications: {
    title: "Notifications",
    empty: "No notifications yet",
    // DEV demo notification content (temporary — see useNotifications).
    inventoryTitle: "Products low in stock",
    inventoryDesc: "6 products dropped below the reorder threshold.",
    calendarTitle: "Meeting in two hours",
    calendarDesc: "Weekly team meeting at 14:00 in the conference room.",
    expensesTitle: "Monthly budget exceeded",
    expensesDesc: "This month's spend is 12% over budget.",
    tasksTitle: "Task past its due date",
    tasksDesc: "‘Submit quarterly report’ was due yesterday.",
    contactsTitle: "New lead awaiting reply",
    contactsDesc: "A new inquiry from the website hasn't been handled yet.",
  },
  // App display names (registry name keys) + catalog/chip action labels. Many are
  // TEMP stub apps today; the keys stay as tools become real.
  apps: {
    calendar: "Calendar",
    tasks: "Tasks",
    contacts: "Contacts",
    expenses: "Expenses",
    notes: "Notes",
    invoices: "Invoices",
    crm: "Customers",
    employees: "Employees",
    shifts: "Shifts",
    payroll: "Payroll",
    suppliers: "Suppliers",
    orders: "Orders",
    bookings: "Appointments",
    projects: "Projects",
    documents: "Documents",
    analytics: "Analytics",
    marketing: "Marketing",
    support: "Support",
    comingSoon: "Coming soon",
    unavailable: "Unavailable",
    adminOnly: "Admin only",
    remove: "Remove",
    pin: "Pin",
    unpin: "Unpin",
  },
  // Tool catalog category labels — one per ToolCategory (packages/cortex-core).
  // Keys only for now; consumed by the upcoming roles-management screen.
  categories: {
    people: "People",
    productivity: "Productivity",
    finance: "Finance",
    operations: "Operations",
    personal: "Personal",
  },
  home: {
    appTabsLabel: "Tool tabs",
    allTab: "All",
    dashboardLabel: "Dashboard",
    emptyInstalledTitle: "No apps yet",
    emptyInstalledHint: "Tap + to add apps to your board.",
  },
  catalog: {
    title: "All tools",
    addToBar: "Add to tools bar",
    removeFromBar: "Remove from tools bar",
  },
  comms: {
    title: "Chat",
    emptyTitle: "No conversations yet",
    emptyHint: "Communication with your team and tools will happen here.",
  },
  profile: {
    title: "Profile",
    // DEV placeholder identity — no auth yet; replace with the session user.
    name: "User",
    contactPlaceholder: "Add email or phone",
    roleAdmin: "Admin",
    roleMember: "Member",
    statusOwner: "Restaurant owner",
    editProfile: "Edit profile",
    nameLabel: "Name",
    namePlaceholder: "The name shown in the app",
    nameSave: "Save",
    nameSaving: "Saving…",
    nameInvalid: "Enter a name, up to 200 characters",
    nameSaveFailed: "Couldn't save the name, try again",
    nameNotConfigured: "The app is not connected to a server",
    menu: "Menu",
    changePhoto: "Change photo",
    avatarChoose: "Choose photo",
    avatarRemove: "Remove photo",
    avatarCancel: "Cancel",
    avatarWorking: "One moment…",
    avatarBadType: "Only images can be uploaded (JPEG, PNG or WebP)",
    avatarTooLarge: "The photo is too large",
    avatarUploadFailed: "Couldn't upload the photo, try again",
    avatarRemoveFailed: "Couldn't remove the photo, try again",
    avatarNotConfigured: "The app is not connected to a server",
    // Section headers
    sectionIdentity: "Identity",
    sectionData: "My data",
    sectionActivity: "Activity",
    sectionSystem: "System",
    sectionSession: "Account",
    // Row labels
    identityCard: "Business card",
    personalDetails: "Personal details",
    organizations: "Organizations",
    appsSummary: "Summary from apps",
    documents: "Documents",
    recentActivity: "Recent activity",
    aiActivity: "What the AI did",
    myAccount: "My account",
    platformAdmin: "Platform admin",
    // Create a new organization (next to the org switcher). Error keys map 1:1 from
    // createOrganizationForCurrentUser in @platform/auth; same never-render-raw rule.
    createOrgTitle: "Create a new organization",
    createOrgPlaceholder: "New organization name",
    createOrgSubmit: "Create organization",
    createOrgSubmitting: "Creating…",
    createOrgInvalidName: "Please enter an organization name",
    createOrgNotAllowed: "You're not allowed to create an organization",
    createOrgNameExists: "You already have an organization with this name",
    createOrgFailed: "Creating the organization failed, please try again",
    createOrgNotConfigured: "The app is not connected to a server",
    hideOrg: "Remove organization",
    hideOrgConfirm: "Remove this organization from your list? You can restore it later.",
    hideOrgNotAllowed: "You're not allowed to remove this organization",
    hideOrgLastOrg: "You can't remove your last organization",
    hideOrgHasMembers: "You can't remove an organization that has other members",
    hideOrgFailed: "Removing the organization failed, please try again",
    hideOrgNotConfigured: "The app is not connected to a server",
    removeOrgConfirm:
      "Remove this organization from your list? If you're the only one in it, it will be hidden and can be restored. If it has other members, you'll leave it: you'll lose access, and what you created stays in the organization.",
    leaveOrgLastOrg: "You can't leave your last organization",
    leaveOrgLastAdmin: "Hand off to another admin before you leave",
    leaveOrgFailed: "Leaving failed, please try again",
  },
  platformAdmin: {
    title: "Platform admin",
    tabUsers: "Users ({count})",
    tabOrgs: "Businesses ({count})",
    searchPlaceholder: "Search by name, email or business",
    noResults: "No results",
    registered: "Registered",
    lastSignIn: "Last sign-in",
    never: "Never signed in",
    noOrgs: "Not in any business",
    noMembers: "No members",
    under: "under {name}",
    created: "created {date}",
    memberCount: "{count} members",
    roleAdmin: "Admin",
    roleMember: "Employee",
    noPasswordYet: "Hasn't chosen a password yet",
    sendLink: "Send login link",
    linkNotEligible: "Can't send a link to this account (it already has a password, belongs to more than one business, or is an admin). Refresh the screen.",
    linkFailed: "Couldn't create the link, try again",
  },
  settings: {
    title: "Settings",
    language: "Language",
    appearance: "Appearance",
    version: "Version",
    languageHe: "עברית",
    languageEn: "English",
    // Theme names are product names (VS Code-inspired) — English in BOTH locales.
    themeAbyss: "Abyss",
    themeMidnight: "Midnight",
    themeSlate: "Slate",
    themeDawn: "Dawn",
    themeQuietLight: "Quiet Light",
    themeClay: "Clay",
    versionAbout:
      "Cortex is a super-app for running your business: every tool you need in one place, tied together by an AI assistant.",
  },
  card: {
    title: "Business card",
    intro: "Create a business card with a link and a QR code that anyone can open — even without the app.",
    name: "Name",
    namePlaceholder: "The name on your card",
    role: "Role or field",
    rolePlaceholder: "e.g. chef, produce supplier, photographer",
    phone: "Phone",
    description: "Short description",
    descriptionPlaceholder: "A few words about you or your business",
    create: "Create card",
    save: "Save",
    saving: "Saving…",
    saved: "Saved",
    nameInvalid: "Enter a name, up to 100 characters",
    tooLong: "One of the fields is too long",
    saveFailed: "Couldn't save the card, try again",
    notConfigured: "The app is not connected to a server",
    unavailable: "Business cards aren't available yet. Try again later.",
    image: "Image or logo",
    imageChoose: "Choose image",
    imageRemove: "Remove image",
    working: "One moment…",
    imageBadType: "Only images can be uploaded (JPEG, PNG or WebP)",
    imageTooLarge: "The image is too large",
    imageFailed: "Couldn't upload the image, try again",
    imageRemoveFailed: "Couldn't remove the image, try again",
    share: "Share",
    shareHint: "Anyone with the link, or who scans the code, sees the card.",
    copy: "Copy link",
    copied: "Link copied",
    copyFailed: "Couldn't copy",
    shareButton: "Share",
    qrLabel: "QR code for the business card",
    dangerZone: "Delete",
    delete: "Delete card",
    deleteConfirm: "Delete the business card? Its link and QR code will stop working.",
    deleteFailed: "Couldn't delete the card, try again",
    publicUnavailable: "This card can't be shown right now. Try again later.",
    joinHint: "You can run your business on Cortex too.",
    join: "Join the app",
  },
  search: {
    hint: "Start typing to search",
    noResults: "No results",
    more: "+{count} more",
  },
  inventory: inventoryEn,
  tasks: tasksEn,
  staff: staffEn,
  notes: notesEn,
  expenses: expensesEn,
  journal: journalEn,
  candidates: candidatesEn,
  time_entries: timeEntriesEn,
  questionnaire: questionnaireEn,
  orders: ordersEn,
  shifts: shiftsEn,
  shopping: shoppingEn,
  training: trainingEn,
};

export const dictionaries: Record<Locale, Messages> = { he, en };

/** Dot-paths into the message tree, e.g. `"home.allTab"`. */
export type MessageKey = {
  [K in keyof Messages]: `${K & string}.${keyof Messages[K] & string}`;
}[keyof Messages];

/** Resolve a dot-path key against a dictionary (falls back to the key itself). */
export function translate(messages: Messages, key: MessageKey): string {
  const [namespace, leaf] = key.split(".") as [keyof Messages, string];
  const section = messages[namespace] as Record<string, string> | undefined;
  return section?.[leaf] ?? key;
}
