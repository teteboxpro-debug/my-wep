import type { Language } from './types';

export interface Translations {
  storeName: string;
  tagline: string;
  adminDashboard: string;
  backToLogin: string;
  backToStore: string;
  back: string;
  language: string;
  // Login
  memberSignIn: string;
  accessCode: string;
  accessCodePlaceholder: string;
  password: string;
  passwordPlaceholder: string;
  login: string;
  signingIn: string;
  requestAccessCode: string;
  forgotPassword: string;
  // Request Access
  requestAccessTitle: string;
  requestAccessDesc: string;
  usernameOptional: string;
  usernamePlaceholder: string;
  contactMethod: string;
  telegramUsername: string;
  whatsappNumber: string;
  telegramPlaceholder: string;
  whatsappPlaceholder: string;
  choosePassword: string;
  starsFeeTitle: string;
  starsFeeDesc: string;
  submitAndPayStars: string;
  submitting: string;
  openTelegramPayment: string;
  waitingServerPayment: string;
  paymentVerifiedTitle: string;
  paymentVerifiedDesc: string;
  checkPaymentStatus: string;
  paymentNotConfigured: string;
  // Forgot Password
  forgotPasswordTitle: string;
  forgotPasswordDesc: string;
  submitRecovery: string;
  recoverySubmitted: string;
  // Store Nav & Layout
  store: string;
  profile: string;
  categories: string;
  selectCategoryPrompt: string;
  filesCount: string;
  passwordSample: string;
  copy: string;
  copied: string;
  sample: string;
  buy: string;
  download: string;
  next: string;
  previous: string;
  pageOf: string;
  noFilesInCategory: string;
  noCategoriesYet: string;
  loading: string;
  // Sample modal & viewer
  samplePasswordTitle: string;
  samplePasswordDesc: string;
  enterSamplePassword: string;
  verifySample: string;
  verifying: string;
  sampleViewerNotice: string;
  swipeDownToClose: string;
  secondsRemaining: string;
  close: string;
  // Download modal & 5 stages
  downloadCodeTitle: string;
  downloadCodeDesc: string;
  enterDownloadCode: string;
  verifyDownload: string;
  downloadReadyTitle: string;
  openDownloadLink: string;
  contactSupport: string;
  stage1: string;
  stage2: string;
  stage3: string;
  stage4: string;
  stage5: string;
  // Profile
  profileTitle: string;
  username: string;
  contactInfo: string;
  accountStatus: string;
  statusActive: string;
  statusBlocked: string;
  statusPending: string;
  lastLogin: string;
  memberSince: string;
  changePassword: string;
  currentPassword: string;
  newPassword: string;
  confirmNewPassword: string;
  updatePassword: string;
  passwordUpdated: string;
  passwordMismatch: string;
  logout: string;
  // Footer
  contactUs: string;
  telegram: string;
  whatsapp: string;
  support: string;
  // Admin Login
  adminLoginTitle: string;
  adminLoginDesc: string;
  adminUsername: string;
  adminPassword: string;
  adminSignIn: string;
  adminLockoutWarning: string;
  // Admin Dashboard
  adminPanelTitle: string;
  overview: string;
  notifications: string;
  usersManagement: string;
  categoriesManagement: string;
  filesManagement: string;
  sampleUpload: string;
  settings: string;
  markRead: string;
  markAllRead: string;
  noNotifications: string;
  accessRequests: string;
  recoveryRequests: string;
  paymentsLog: string;
  registeredUsers: string;
  addUser: string;
  generateCode: string;
  unblockUser: string;
  blockUser: string;
  resetPassword: string;
  viewDetails: string;
  approveAndGenerate: string;
  reject: string;
  resolve: string;
  addCategory: string;
  editCategory: string;
  deleteCategory: string;
  categoryName: string;
  samplePasswordLabel: string;
  sortOrder: string;
  moveUp: string;
  moveDown: string;
  addFile: string;
  editFile: string;
  deleteFile: string;
  selectCategory: string;
  fileName: string;
  price: string;
  downloadCode: string;
  downloadLink: string;
  purchaseLink: string;
  uploadSampleImage: string;
  selectImageFile: string;
  upload: string;
  sampleUploaded: string;
  noSampleUploaded: string;
  saveChanges: string;
  cancel: string;
  confirmDelete: string;
  savedSuccessfully: string;
  contactType: string;
  contactValue: string;
  passwordStatus: string;
  registrationDate: string;
  actions: string;
  paymentStatus: string;
  requestStatus: string;
  paid: string;
  unpaid: string;
  approved: string;
  rejected: string;
  resolved: string;
  totalUsers: string;
  blockedUsers: string;
  pendingRequests: string;
  totalCategories: string;
  totalFiles: string;
  unreadAlerts: string;
  telegramLink: string;
  whatsappLink: string;
  supportLink: string;
  instagramLink: string;
  twitterLink: string;
  youtubeLink: string;
  storeContactInfo: string;
  // Homepage Free Videos Download Box & Archive Password
  freeVideosTitle: string;
  freeVideosSubtitle: string;
  freeVideosPlaceholder: string;
  freeVideosEnter: string;
  freeVideosChecking: string;
  freeVideosEmptyError: string;
  freeVideosInvalidCode: string;
  freeVideosUnavailable: string;
  freeVideosVerifiedPrefix: string;
  freeVideosVerifiedSuffix: string;
  freeVideosDownloadBtn: string;
  freeVideosArchivePasswordLabel: string;
  freeVideosCopyPasswordBtn: string;
  freeVideosArchivePasswordCopied: string;
  freeVideosArchivePasswordDesc: string;
}

export const TRANSLATIONS: Record<Language, Translations> = {
  en: {
    storeName: 'ETEBOX VIP FOR MOVIES',
    tagline: 'Private Digital Cinema Archive',
    adminDashboard: 'Admin Dashboard',
    backToLogin: 'Back to Login',
    backToStore: 'Back to Store',
    back: 'Back',
    language: 'Language',
    memberSignIn: 'VIP Member Access',
    accessCode: 'Access Code',
    accessCodePlaceholder: 'Enter your VIP access code',
    password: 'Password',
    passwordPlaceholder: 'Enter your password',
    login: 'Login',
    signingIn: 'Signing in...',
    requestAccessCode: 'Request Access Code',
    forgotPassword: 'Forgot Password',
    requestAccessTitle: 'Request VIP Access Code',
    requestAccessDesc:
      'Enter one contact method (Telegram or WhatsApp), choose your password, and complete the 200 Telegram Stars verification payment. Access is activated only after administrator approval.',
    usernameOptional: 'Display Name',
    usernamePlaceholder: 'Your preferred name',
    contactMethod: 'Contact Method',
    telegramUsername: 'Telegram Username',
    whatsappNumber: 'WhatsApp Number',
    telegramPlaceholder: '@username',
    whatsappPlaceholder: '+1234567890',
    choosePassword: 'Choose Password',
    starsFeeTitle: '200 Telegram Stars Verification Fee',
    starsFeeDesc:
      'Payments are verified directly through the Telegram Bot API on our server. Screenshots are not accepted.',
    submitAndPayStars: 'Submit & Pay 200 Telegram Stars',
    submitting: 'Submitting...',
    openTelegramPayment: 'Pay 200 Telegram Stars in Telegram',
    waitingServerPayment: 'Waiting for server payment confirmation from Telegram...',
    paymentVerifiedTitle: 'Payment Confirmed — Awaiting Administrator Approval',
    paymentVerifiedDesc:
      'Your 200 Telegram Stars payment has been verified on the server. The administrator has been notified and will generate your Access Code shortly.',
    checkPaymentStatus: 'Refresh Payment Status',
    paymentNotConfigured:
      'Your access request has been recorded. Live Telegram Stars invoicing activates once TELEGRAM_BOT_TOKEN is configured on the server.',
    forgotPasswordTitle: 'Password Recovery Request',
    forgotPasswordDesc:
      'Submit the Telegram username or WhatsApp number linked to your account. An administrator will verify your identity and reset your password.',
    submitRecovery: 'Send Recovery Request',
    recoverySubmitted:
      'Password recovery request sent to the administrator. You will be contacted directly once your password is reset.',
    store: 'Store',
    profile: 'Profile',
    categories: 'Categories',
    selectCategoryPrompt: 'Select a category from the sidebar to browse VIP movie files.',
    filesCount: 'files',
    passwordSample: 'PASSWORD Sample',
    copy: 'Copy',
    copied: 'Copied',
    sample: 'SAMPLE',
    buy: 'BUY',
    download: 'DOWNLOAD',
    next: 'Next',
    previous: 'Previous',
    pageOf: 'Page',
    noFilesInCategory: 'No files have been added to this category yet.',
    noCategoriesYet: 'No categories are available yet.',
    loading: 'Loading...',
    samplePasswordTitle: 'Enter Sample Password',
    samplePasswordDesc: 'Verify the category sample password to preview this file for 25 seconds.',
    enterSamplePassword: 'Sample password',
    verifySample: 'View Sample',
    verifying: 'Verifying...',
    sampleViewerNotice: 'Protected VIP Sample Preview',
    swipeDownToClose: 'Swipe down to close',
    secondsRemaining: 's remaining',
    close: 'Close',
    downloadCodeTitle: 'Enter Download Code',
    downloadCodeDesc:
      'Enter the private download code provided after purchase. Failed attempts are permanently tracked on your account.',
    enterDownloadCode: 'Download code',
    verifyDownload: 'Verify & Download',
    downloadReadyTitle: 'Download Verified',
    openDownloadLink: 'Proceed to Download',
    contactSupport: 'Contact Support',
    stage1: 'Invalid code. Please try again.',
    stage2: 'Invalid code. Please try again.',
    stage3:
      'Invalid code. You have 2 attempts remaining. Your account will be blocked if you fail again.',
    stage4:
      'Invalid code. Second warning. You have 1 attempt remaining. Your next failure will block your account.',
    stage5: 'Your account has been permanently blocked. Please contact support.',
    profileTitle: 'Member Profile',
    username: 'Username',
    contactInfo: 'Contact Information',
    accountStatus: 'Account Status',
    statusActive: 'Active',
    statusBlocked: 'Blocked',
    statusPending: 'Pending',
    lastLogin: 'Last Login',
    memberSince: 'Registered',
    changePassword: 'Change Password',
    currentPassword: 'Current Password',
    newPassword: 'New Password',
    confirmNewPassword: 'Confirm New Password',
    updatePassword: 'Update Password',
    passwordUpdated: 'Password updated successfully.',
    passwordMismatch: 'New password and confirmation do not match.',
    logout: 'Logout',
    contactUs: 'Contact & Support',
    telegram: 'Telegram',
    whatsapp: 'WhatsApp',
    support: 'Support',
    adminLoginTitle: 'Administrator Portal',
    adminLoginDesc: 'Restricted access for ETEBOX VIP FOR MOVIES administrators.',
    adminUsername: 'Administrator Username',
    adminPassword: 'Administrator Password',
    adminSignIn: 'Sign In to Dashboard',
    adminLockoutWarning: '2 consecutive failed attempts will lock administrator login for 5 hours.',
    adminPanelTitle: 'Administrator Dashboard',
    overview: 'Overview',
    notifications: 'Notifications',
    usersManagement: 'User Management',
    categoriesManagement: 'Categories',
    filesManagement: 'Files',
    sampleUpload: 'Sample Images',
    settings: 'Settings',
    markRead: 'Mark Read',
    markAllRead: 'Mark All Read',
    noNotifications: 'No notifications yet.',
    accessRequests: 'Access Requests',
    recoveryRequests: 'Password Recovery',
    paymentsLog: 'Stars Payments',
    registeredUsers: 'Registered Users',
    addUser: 'Add User',
    generateCode: 'Generate Code',
    unblockUser: 'Unblock',
    blockUser: 'Block Permanently',
    resetPassword: 'Reset Password',
    viewDetails: 'Details',
    approveAndGenerate: 'Approve & Generate Code',
    reject: 'Reject',
    resolve: 'Mark Resolved',
    addCategory: 'Add Category',
    editCategory: 'Edit Category',
    deleteCategory: 'Delete',
    categoryName: 'Category Name',
    samplePasswordLabel: 'Sample Password',
    sortOrder: 'Sort Order',
    moveUp: 'Up',
    moveDown: 'Down',
    addFile: 'Add File',
    editFile: 'Edit File',
    deleteFile: 'Delete',
    selectCategory: 'Select Category',
    fileName: 'File Name',
    price: 'Price',
    downloadCode: 'Download Code',
    downloadLink: 'Download Link',
    purchaseLink: 'Purchase Link',
    uploadSampleImage: 'Upload Sample Image',
    selectImageFile: 'Select Image (JPG, PNG, WEBP, GIF — max 5 MB)',
    upload: 'Upload Image',
    sampleUploaded: 'Uploaded',
    noSampleUploaded: 'Missing',
    saveChanges: 'Save Changes',
    cancel: 'Cancel',
    confirmDelete: 'Confirm Delete',
    savedSuccessfully: 'Saved successfully.',
    contactType: 'Contact Type',
    contactValue: 'Contact Value',
    passwordStatus: 'Password Status',
    registrationDate: 'Registration Date',
    actions: 'Actions',
    paymentStatus: 'Payment',
    requestStatus: 'Request',
    paid: 'Paid (200 Stars)',
    unpaid: 'Awaiting Payment',
    approved: 'Approved',
    rejected: 'Rejected',
    resolved: 'Resolved',
    totalUsers: 'Total Users',
    blockedUsers: 'Blocked Users',
    pendingRequests: 'Pending Requests',
    totalCategories: 'Categories',
    totalFiles: 'Movie Files',
    unreadAlerts: 'Unread Alerts',
    telegramLink: 'Telegram Contact Link',
    whatsappLink: 'WhatsApp Contact Link',
    supportLink: 'Support Link',
    instagramLink: 'Instagram Link',
    twitterLink: 'X / Twitter Link',
    youtubeLink: 'YouTube Link',
    storeContactInfo: 'Store Contact Information',
    freeVideosTitle: 'FREE VIDEOS DOWNLOAD CODE',
    freeVideosSubtitle: 'Enter your video download code to reveal your direct download link.',
    freeVideosPlaceholder: 'Enter video code here',
    freeVideosEnter: 'ENTER',
    freeVideosChecking: 'CHECKING...',
    freeVideosEmptyError: 'Please enter a video code.',
    freeVideosInvalidCode: 'Invalid or expired code.',
    freeVideosUnavailable: 'This video link is currently unavailable.',
    freeVideosVerifiedPrefix: 'Code',
    freeVideosVerifiedSuffix: 'verified! Ready to download.',
    freeVideosDownloadBtn: 'DOWNLOAD',
    freeVideosArchivePasswordLabel: 'ARCHIVE PASSWORD',
    freeVideosCopyPasswordBtn: 'COPY PASSWORD',
    freeVideosArchivePasswordCopied: 'Password copied successfully.',
    freeVideosArchivePasswordDesc:
      'This is the password to extract the downloaded compressed file.',
  },
  ar: {
    storeName: 'ETEBOX VIP FOR MOVIES',
    tagline: 'أرشيف السينما الرقمية الخاص بكبار الشخصيات',
    adminDashboard: 'لوحة التحكم',
    backToLogin: 'العودة لتسجيل الدخول',
    backToStore: 'العودة إلى المتجر',
    back: 'رجوع',
    language: 'اللغة',
    memberSignIn: 'دخول أعضاء VIP',
    accessCode: 'رمز الدخول',
    accessCodePlaceholder: 'أدخل رمز الدخول الخاص بك',
    password: 'كلمة المرور',
    passwordPlaceholder: 'أدخل كلمة المرور',
    login: 'تسجيل الدخول',
    signingIn: 'جارٍ تسجيل الدخول...',
    requestAccessCode: 'طلب رمز دخول',
    forgotPassword: 'نسيت كلمة المرور',
    requestAccessTitle: 'طلب رمز دخول VIP',
    requestAccessDesc:
      'أدخل وسيلة تواصل واحدة (تيليجرام أو واتساب)، اختر كلمة مرور، وأكمل دفع 200 نجمة تيليجرام. لا يتم تفعيل الحساب إلا بعد موافقة الإدارة وإصدار الرمز.',
    usernameOptional: 'اسم المستخدم',
    usernamePlaceholder: 'الاسم المفضل',
    contactMethod: 'وسيلة التواصل',
    telegramUsername: 'معرف تيليجرام',
    whatsappNumber: 'رقم واتساب',
    telegramPlaceholder: '@username',
    whatsappPlaceholder: '+966501234567',
    choosePassword: 'اختر كلمة المرور',
    starsFeeTitle: 'رسوم التفعيل: 200 نجمة تيليجرام',
    starsFeeDesc:
      'يتم التحقق من الدفع تلقائياً عبر خادم Telegram Bot API. لا تُقبل لقطات الشاشة كإثبات دفع.',
    submitAndPayStars: 'إرسال الطلب ودفع 200 نجمة تيليجرام',
    submitting: 'جارٍ الإرسال...',
    openTelegramPayment: 'دفع 200 نجمة في تيليجرام',
    waitingServerPayment: 'بانتظار تأكيد الدفع من خادم تيليجرام...',
    paymentVerifiedTitle: 'تم تأكيد الدفع — بانتظار موافقة الإدارة',
    paymentVerifiedDesc:
      'تم التحقق من دفع 200 نجمة تيليجرام بنجاح على الخادم. تم إشعار المدير وسيقوم بإنشاء رمز الدخول الخاص بك قريباً.',
    checkPaymentStatus: 'تحديث حالة الدفع',
    paymentNotConfigured:
      'تم حفظ طلب الدخول الخاص بك. يتم إنشاء فواتير نجوم تيليجرام المباشرة بعد ضبط TELEGRAM_BOT_TOKEN على الخادم.',
    forgotPasswordTitle: 'طلب استعادة كلمة المرور',
    forgotPasswordDesc:
      'أدخل معرف تيليجرام أو رقم واتساب المرتبط بحسابك لإرسال طلب استعادة إلى الإدارة.',
    submitRecovery: 'إرسال طلب الاستعادة',
    recoverySubmitted:
      'تم إرسال طلب استعادة كلمة المرور إلى الإدارة. سيتم التواصل معك فور إعادة التعيين.',
    store: 'المتجر',
    profile: 'الملف الشخصي',
    categories: 'الأقسام',
    selectCategoryPrompt: 'اختر قسماً من القائمة الجانبية لاستعراض ملفات الأفلام.',
    filesCount: 'ملفات',
    passwordSample: 'PASSWORD Sample',
    copy: 'نسخ',
    copied: 'تم النسخ',
    sample: 'SAMPLE',
    buy: 'BUY',
    download: 'DOWNLOAD',
    next: 'التالي',
    previous: 'السابق',
    pageOf: 'صفحة',
    noFilesInCategory: 'لا توجد ملفات في هذا القسم حالياً.',
    noCategoriesYet: 'لا توجد أقسام متاحة حالياً.',
    loading: 'جارٍ التحميل...',
    samplePasswordTitle: 'أدخل كلمة مرور العينة',
    samplePasswordDesc: 'تحقق من كلمة مرور عينة القسم لعرض الصورة لمدة 25 ثانية.',
    enterSamplePassword: 'كلمة مرور العينة',
    verifySample: 'عرض العينة',
    verifying: 'جارٍ التحقق...',
    sampleViewerNotice: 'معاينة عينة محمية VIP',
    swipeDownToClose: 'اسحب للأسفل للإغلاق',
    secondsRemaining: 'ثانية متبقية',
    close: 'إغلاق',
    downloadCodeTitle: 'أدخل رمز التحميل',
    downloadCodeDesc:
      'أدخل رمز التحميل السري الخاص بالملف. يتم تتبع المحاولات الفاشلة بشكل دائم على الخادم.',
    enterDownloadCode: 'رمز التحميل',
    verifyDownload: 'تحقق وتحميل',
    downloadReadyTitle: 'تم التحقق من الرمز',
    openDownloadLink: 'الانتقال إلى رابط التحميل',
    contactSupport: 'تواصل مع الدعم',
    stage1: 'الرمز غير صحيح. يرجى المحاولة مرة أخرى.',
    stage2: 'الرمز غير صحيح. يرجى المحاولة مرة أخرى.',
    stage3:
      'الرمز غير صحيح. لديك محاولتان متبقيتان. سيتم حظر حسابك إذا فشلت مرة أخرى.',
    stage4:
      'الرمز غير صحيح. التحذير الثاني. لديك محاولة واحدة متبقية. الفشل القادم سيؤدي لحظر حسابك.',
    stage5: 'تم حظر حسابك بشكل دائم. يرجى التواصل مع الدعم الفني.',
    profileTitle: 'الملف الشخصي',
    username: 'اسم المستخدم',
    contactInfo: 'معلومات التواصل',
    accountStatus: 'حالة الحساب',
    statusActive: 'نشط',
    statusBlocked: 'محظور',
    statusPending: 'قيد الانتظار',
    lastLogin: 'آخر تسجيل دخول',
    memberSince: 'تاريخ التسجيل',
    changePassword: 'تغيير كلمة المرور',
    currentPassword: 'كلمة المرور الحالية',
    newPassword: 'كلمة المرور الجديدة',
    confirmNewPassword: 'تأكيد كلمة المرور الجديدة',
    updatePassword: 'تحديث كلمة المرور',
    passwordUpdated: 'تم تحديث كلمة المرور بنجاح.',
    passwordMismatch: 'كلمة المرور الجديدة وتأكيدها غير متطابقين.',
    logout: 'تسجيل الخروج',
    contactUs: 'التواصل والدعم',
    telegram: 'تيليجرام',
    whatsapp: 'واتساب',
    support: 'الدعم الفني',
    adminLoginTitle: 'بوابة الإدارة',
    adminLoginDesc: 'دخول مخصص لمديري متجر ETEBOX VIP FOR MOVIES فقط.',
    adminUsername: 'اسم مستخدم المدير',
    adminPassword: 'كلمة مرور المدير',
    adminSignIn: 'دخول لوحة التحكم',
    adminLockoutWarning: 'محاولتان خاطئتان متتاليتان تؤديان إلى قفل دخول الإدارة لمدة 5 ساعات.',
    adminPanelTitle: 'لوحة تحكم المدير',
    overview: 'نظرة عامة',
    notifications: 'الإشعارات',
    usersManagement: 'إدارة المستخدمين',
    categoriesManagement: 'إدارة الأقسام',
    filesManagement: 'إدارة الملفات',
    sampleUpload: 'صور العينات',
    settings: 'الإعدادات',
    markRead: 'تحديد كمقروء',
    markAllRead: 'تحديد الكل كمقروء',
    noNotifications: 'لا توجد إشعارات حالياً.',
    accessRequests: 'طلبات الدخول',
    recoveryRequests: 'استعادة كلمات المرور',
    paymentsLog: 'سجل مدفوعات النجوم',
    registeredUsers: 'المستخدمون المسجلون',
    addUser: 'إضافة مستخدم',
    generateCode: 'توليد رمز دخول',
    unblockUser: 'رفع الحظر',
    blockUser: 'حظر دائم',
    resetPassword: 'إعادة تعيين كلمة المرور',
    viewDetails: 'التفاصيل',
    approveAndGenerate: 'موافقة وتوليد الرمز',
    reject: 'رفض',
    resolve: 'تم الحل',
    addCategory: 'إضافة قسم',
    editCategory: 'تعديل القسم',
    deleteCategory: 'حذف',
    categoryName: 'اسم القسم',
    samplePasswordLabel: 'كلمة مرور العينة',
    sortOrder: 'الترتيب',
    moveUp: 'أعلى',
    moveDown: 'أسفل',
    addFile: 'إضافة ملف',
    editFile: 'تعديل الملف',
    deleteFile: 'حذف',
    selectCategory: 'اختر القسم',
    fileName: 'اسم الملف',
    price: 'السعر',
    downloadCode: 'رمز التحميل',
    downloadLink: 'رابط التحميل',
    purchaseLink: 'رابط الشراء',
    uploadSampleImage: 'رفع صورة العينة',
    selectImageFile: 'اختر صورة (JPG, PNG, WEBP, GIF — حد أقصى 5 ميجابايت)',
    upload: 'رفع الصورة',
    sampleUploaded: 'مرفوعة',
    noSampleUploaded: 'غير مرفوعة',
    saveChanges: 'حفظ التغييرات',
    cancel: 'إلغاء',
    confirmDelete: 'تأكيد الحذف',
    savedSuccessfully: 'تم الحفظ بنجاح.',
    contactType: 'نوع التواصل',
    contactValue: 'قيمة التواصل',
    passwordStatus: 'حالة كلمة المرور',
    registrationDate: 'تاريخ التسجيل',
    actions: 'الإجراءات',
    paymentStatus: 'الدفع',
    requestStatus: 'الحالة',
    paid: 'مدفوع (200 نجمة)',
    unpaid: 'بانتظار الدفع',
    approved: 'مقبول',
    rejected: 'مرفوض',
    resolved: 'تم الحل',
    totalUsers: 'إجمالي المستخدمين',
    blockedUsers: 'المحظورون',
    pendingRequests: 'طلبات معلقة',
    totalCategories: 'الأقسام',
    totalFiles: 'ملفات الأفلام',
    unreadAlerts: 'إشعارات غير مقروءة',
    telegramLink: 'رابط تيليجرام',
    whatsappLink: 'رابط واتساب',
    supportLink: 'رابط الدعم الفني',
    instagramLink: 'رابط إنستغرام',
    twitterLink: 'رابط إكس / تويتر',
    youtubeLink: 'رابط يوتيوب',
    storeContactInfo: 'معلومات التواصل للمتجر',
    freeVideosTitle: 'رمز تحميل الفيديوهات المجانية',
    freeVideosSubtitle: 'أدخل رمز تحميل الفيديو للحصول على رابط التنزيل المباشر.',
    freeVideosPlaceholder: 'أدخل رمز الفيديو هنا',
    freeVideosEnter: 'دخول',
    freeVideosChecking: 'جارٍ التحقق...',
    freeVideosEmptyError: 'يرجى إدخال رمز الفيديو.',
    freeVideosInvalidCode: 'رمز غير صحيح أو منتهي الصلاحية.',
    freeVideosUnavailable: 'رابط الفيديو غير متاح حالياً.',
    freeVideosVerifiedPrefix: 'تم التحقق من الرمز',
    freeVideosVerifiedSuffix: 'بنجاح.',
    freeVideosDownloadBtn: 'تنزيل',
    freeVideosArchivePasswordLabel: 'كلمة سر فك الضغط',
    freeVideosCopyPasswordBtn: 'نسخ كلمة السر',
    freeVideosArchivePasswordCopied: 'تم نسخ كلمة السر بنجاح.',
    freeVideosArchivePasswordDesc: 'هذه كلمة السر لفك ضغط الملف المضغوط بعد تحميله.',
  },
  ru: {
    storeName: 'ETEBOX VIP FOR MOVIES',
    tagline: 'Приватный цифровой киноархив',
    adminDashboard: 'Панель администратора',
    backToLogin: 'Назад ко входу',
    backToStore: 'Назад в магазин',
    back: 'Назад',
    language: 'Язык',
    memberSignIn: 'Вход для VIP-участников',
    accessCode: 'Код доступа',
    accessCodePlaceholder: 'Введите ваш VIP-код доступа',
    password: 'Пароль',
    passwordPlaceholder: 'Введите пароль',
    login: 'Войти',
    signingIn: 'Вход...',
    requestAccessCode: 'Запросить код доступа',
    forgotPassword: 'Забыли пароль',
    requestAccessTitle: 'Запрос VIP-кода доступа',
    requestAccessDesc:
      'Укажите один контакт (Telegram или WhatsApp), выберите пароль и оплатите 200 Telegram Stars. Доступ активируется только после проверки и одобрения администратором.',
    usernameOptional: 'Имя пользователя',
    usernamePlaceholder: 'Ваше имя',
    contactMethod: 'Способ связи',
    telegramUsername: 'Имя в Telegram',
    whatsappNumber: 'Номер WhatsApp',
    telegramPlaceholder: '@username',
    whatsappPlaceholder: '+79991234567',
    choosePassword: 'Придумайте пароль',
    starsFeeTitle: 'Оплата проверки: 200 Telegram Stars',
    starsFeeDesc:
      'Оплата проверяется сервером через Telegram Bot API. Скриншоты не принимаются.',
    submitAndPayStars: 'Отправить и оплатить 200 Stars',
    submitting: 'Отправка...',
    openTelegramPayment: 'Оплатить 200 Telegram Stars',
    waitingServerPayment: 'Ожидание подтверждения оплаты сервером Telegram...',
    paymentVerifiedTitle: 'Оплата подтверждена — ожидание одобрения',
    paymentVerifiedDesc:
      'Оплата 200 Telegram Stars подтверждена на сервере. Администратор получил уведомление и скоро выдаст вам код доступа.',
    checkPaymentStatus: 'Проверить статус оплаты',
    paymentNotConfigured:
      'Запрос зарегистрирован. Выставление счетов Telegram Stars станет доступно после настройки TELEGRAM_BOT_TOKEN на сервере.',
    forgotPasswordTitle: 'Запрос восстановления пароля',
    forgotPasswordDesc:
      'Укажите ваш Telegram или номер WhatsApp. Администратор получит запрос и поможет восстановить доступ.',
    submitRecovery: 'Отправить запрос',
    recoverySubmitted:
      'Запрос на восстановление пароля отправлен администратору. С вами свяжутся после сброса.',
    store: 'Магазин',
    profile: 'Профиль',
    categories: 'Категории',
    selectCategoryPrompt: 'Выберите категорию в боковой панели для просмотра файлов.',
    filesCount: 'файлов',
    passwordSample: 'PASSWORD Sample',
    copy: 'Копировать',
    copied: 'Скопировано',
    sample: 'SAMPLE',
    buy: 'BUY',
    download: 'DOWNLOAD',
    next: 'Далее',
    previous: 'Назад',
    pageOf: 'Страница',
    noFilesInCategory: 'В этой категории пока нет файлов.',
    noCategoriesYet: 'Категории пока не добавлены.',
    loading: 'Загрузка...',
    samplePasswordTitle: 'Введите пароль образца',
    samplePasswordDesc: 'Введите пароль категории для просмотра образца на 25 секунд.',
    enterSamplePassword: 'Пароль образца',
    verifySample: 'Показать образец',
    verifying: 'Проверка...',
    sampleViewerNotice: 'Защищенный просмотр образца VIP',
    swipeDownToClose: 'Смахните вниз, чтобы закрыть',
    secondsRemaining: 'с осталось',
    close: 'Закрыть',
    downloadCodeTitle: 'Введите код загрузки',
    downloadCodeDesc:
      'Введите персональный код загрузки. Неудачные попытки отслеживаются на сервере.',
    enterDownloadCode: 'Код загрузки',
    verifyDownload: 'Проверить и скачать',
    downloadReadyTitle: 'Код подтвержден',
    openDownloadLink: 'Перейти к загрузке',
    contactSupport: 'Связаться с поддержкой',
    stage1: 'Неверный код. Пожалуйста, попробуйте снова.',
    stage2: 'Неверный код. Пожалуйста, попробуйте снова.',
    stage3:
      'Неверный код. Осталось 2 попытки. Ваш аккаунт будет заблокирован при дальнейших ошибках.',
    stage4:
      'Неверный код. Второе предупреждение. Осталась 1 попытка. Следующая ошибка заблокирует ваш аккаунт.',
    stage5: 'Ваш аккаунт заблокирован навсегда. Пожалуйста, свяжитесь с поддержкой.',
    profileTitle: 'Профиль участника',
    username: 'Имя пользователя',
    contactInfo: 'Контактные данные',
    accountStatus: 'Статус аккаунта',
    statusActive: 'Активен',
    statusBlocked: 'Заблокирован',
    statusPending: 'Ожидает',
    lastLogin: 'Последний вход',
    memberSince: 'Дата регистрации',
    changePassword: 'Сменить пароль',
    currentPassword: 'Текущий пароль',
    newPassword: 'Новый пароль',
    confirmNewPassword: 'Подтвердите новый пароль',
    updatePassword: 'Обновить пароль',
    passwordUpdated: 'Пароль успешно обновлен.',
    passwordMismatch: 'Пароли не совпадают.',
    logout: 'Выйти',
    contactUs: 'Контакты и поддержка',
    telegram: 'Telegram',
    whatsapp: 'WhatsApp',
    support: 'Поддержка',
    adminLoginTitle: 'Портал администратора',
    adminLoginDesc: 'Закрытый доступ для администраторов ETEBOX VIP FOR MOVIES.',
    adminUsername: 'Логин администратора',
    adminPassword: 'Пароль администратора',
    adminSignIn: 'Войти в панель',
    adminLockoutWarning: '2 неудачные попытки подряд заблокируют вход администратора на 5 часов.',
    adminPanelTitle: 'Панель администратора',
    overview: 'Обзор',
    notifications: 'Уведомления',
    usersManagement: 'Пользователи',
    categoriesManagement: 'Категории',
    filesManagement: 'Файлы',
    sampleUpload: 'Образцы',
    settings: 'Настройки',
    markRead: 'Прочитано',
    markAllRead: 'Прочитать все',
    noNotifications: 'Уведомлений пока нет.',
    accessRequests: 'Запросы доступа',
    recoveryRequests: 'Восстановление пароля',
    paymentsLog: 'Оплаты Stars',
    registeredUsers: 'Пользователи',
    addUser: 'Добавить',
    generateCode: 'Создать код',
    unblockUser: 'Разблокировать',
    blockUser: 'Заблокировать',
    resetPassword: 'Сброс пароля',
    viewDetails: 'Детали',
    approveAndGenerate: 'Одобрить и выдать код',
    reject: 'Отклонить',
    resolve: 'Решено',
    addCategory: 'Добавить категорию',
    editCategory: 'Изменить',
    deleteCategory: 'Удалить',
    categoryName: 'Название категории',
    samplePasswordLabel: 'Пароль образца',
    sortOrder: 'Порядок',
    moveUp: 'Вверх',
    moveDown: 'Вниз',
    addFile: 'Добавить файл',
    editFile: 'Изменить файл',
    deleteFile: 'Удалить',
    selectCategory: 'Выберите категорию',
    fileName: 'Название файла',
    price: 'Цена',
    downloadCode: 'Код загрузки',
    downloadLink: 'Ссылка загрузки',
    purchaseLink: 'Ссылка покупки',
    uploadSampleImage: 'Загрузить образец',
    selectImageFile: 'Выберите изображение (JPG, PNG, WEBP, GIF — до 5 МБ)',
    upload: 'Загрузить',
    sampleUploaded: 'Загружен',
    noSampleUploaded: 'Нет',
    saveChanges: 'Сохранить',
    cancel: 'Отмена',
    confirmDelete: 'Подтвердить удаление',
    savedSuccessfully: 'Успешно сохранено.',
    contactType: 'Тип контакта',
    contactValue: 'Контакт',
    passwordStatus: 'Статус пароля',
    registrationDate: 'Регистрация',
    actions: 'Действия',
    paymentStatus: 'Оплата',
    requestStatus: 'Статус',
    paid: 'Оплачено (200 Stars)',
    unpaid: 'Ожидает оплаты',
    approved: 'Одобрен',
    rejected: 'Отклонен',
    resolved: 'Решено',
    totalUsers: 'Пользователей',
    blockedUsers: 'Заблокировано',
    pendingRequests: 'Ожидают проверки',
    totalCategories: 'Категории',
    totalFiles: 'Файлы фильмов',
    unreadAlerts: 'Новые уведомления',
    telegramLink: 'Ссылка Telegram',
    whatsappLink: 'Ссылка WhatsApp',
    supportLink: 'Ссылка поддержки',
    instagramLink: 'Ссылка Instagram',
    twitterLink: 'Ссылка X / Twitter',
    youtubeLink: 'Ссылка YouTube',
    storeContactInfo: 'Контактная информация магазина',
    freeVideosTitle: 'КОД СКАЧИВАНИЯ БЕСПЛАТНЫХ ВИДЕО',
    freeVideosSubtitle: 'Введите код скачивания видео, чтобы получить прямую ссылку.',
    freeVideosPlaceholder: 'Введите код видео здесь',
    freeVideosEnter: 'ВОЙТИ',
    freeVideosChecking: 'ПРОВЕРКА...',
    freeVideosEmptyError: 'Пожалуйста, введите код видео.',
    freeVideosInvalidCode: 'Неверный или просроченный код.',
    freeVideosUnavailable: 'Эта ссылка на видео временно недоступна.',
    freeVideosVerifiedPrefix: 'Код',
    freeVideosVerifiedSuffix: 'подтверждён! Готово к скачиванию.',
    freeVideosDownloadBtn: 'СКАЧАТЬ',
    freeVideosArchivePasswordLabel: 'ПАРОЛЬ АРХИВА',
    freeVideosCopyPasswordBtn: 'КОПИРОВАТЬ ПАРОЛЬ',
    freeVideosArchivePasswordCopied: 'Пароль успешно скопирован.',
    freeVideosArchivePasswordDesc:
      'Этот пароль необходим для распаковки загруженного архива.',
  },
};

export function getDownloadStageMessage(lang: Language, stage: number): string {
  const t = TRANSLATIONS[lang];
  if (stage === 1) return t.stage1;
  if (stage === 2) return t.stage2;
  if (stage === 3) return t.stage3;
  if (stage === 4) return t.stage4;
  return t.stage5;
}
