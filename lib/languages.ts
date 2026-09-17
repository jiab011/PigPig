export const languages = [
 ['中文','zh-CN'],['English','en-US'],['日本語','ja-JP'],['한국어','ko-KR'],['粤语','yue-Hant-HK'],['Français','fr-FR'],['Deutsch','de-DE'],['Español','es-ES'],['Português','pt-PT'],['Русский','ru-RU'],['Italiano','it-IT'],['العربية','ar-SA'],['हिन्दी','hi-IN'],['ไทย','th-TH'],['Tiếng Việt','vi-VN'],['Bahasa Indonesia','id-ID'],['Bahasa Melayu','ms-MY'],['Nederlands','nl-NL'],['Polski','pl-PL'],['Türkçe','tr-TR'],['Svenska','sv-SE'],['Dansk','da-DK'],['Norsk','nb-NO'],['Suomi','fi-FI'],['Ελληνικά','el-GR'],['Čeština','cs-CZ']
] as const;
export const languageOptions = languages.map(([value])=>({value,label:value}));
