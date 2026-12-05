/**
 * The "Rate this app" entry in Settings.
 *
 * Only one string, and it opens the Play listing rather than the card. The
 * card is asked for at a moment the app chooses; a button that asked for it
 * would often do nothing at all, because the store enforces a quota and never
 * says so.
 */
const EN = { label: 'Rate this app' };

const COPY: Record<string, string> = {
  ar: 'قيّم هذا التطبيق',
  ur: 'اس ایپ کو ریٹ کریں',
  fa: 'به این برنامه امتیاز دهید',
  ps: 'دې اپ ته درجه ورکړئ',
  fr: 'Noter cette application',
  tr: 'Bu uygulamayı puanla',
  ru: 'Оценить приложение',
  uz: 'Ilovani baholang',
  kk: 'Қолданбаны бағалаңыз',
  zh: '给此应用评分',
  vi: 'Đánh giá ứng dụng này',
  az: 'Tətbiqi qiymətləndirin',
  bs: 'Ocijeni ovu aplikaciju',
  bg: 'Оценете приложението',
  si: 'මෙම යෙදුම ශ්‍රේණිගත කරන්න',
  hi: 'इस ऐप को रेटिंग दें',
  id: 'Beri nilai aplikasi ini',
  ms: 'Nilai aplikasi ini',
  ml: 'ഈ ആപ്പിന് റേറ്റിംഗ് നൽകുക',
  bn: 'এই অ্যাপটি রেট করুন',
  ta: 'இந்தச் செயலியை மதிப்பிடுங்கள்',
  te: 'ఈ యాప్‌ను రేట్ చేయండి',
  so: 'Qiimee barnaamijkan',
  sw: 'Kadiria programu hii',
};

export function appReviewText(language: string, key: 'label'): string {
  const value = COPY[String(language || 'en').toLowerCase()];
  return value || EN[key];
}
