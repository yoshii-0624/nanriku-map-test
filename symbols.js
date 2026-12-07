export const SYMBOL_CATS = ['すべて', '点・基本', '交通・標識', '官公署', '公共・教育', '文化・史跡', '産業・測量', '自然・植生'];

export const SYMBOLS = [
  { id: 'dot', name: '点（記号なし）', cat: '点・基本', svg: '<circle cx="0" cy="0" r="3.2" fill="currentColor"/>' },
  { id: 'map_pin', name: 'マップピン', cat: '点・基本', viewBox: '-10 -22 20 24', svg: '<path d="M0 0 C-4.5 -5.5 -7.5 -9.5 -7.5 -13.5 A7.5 7.5 0 1 1 7.5 -13.5 C7.5 -9.5 4.5 -5.5 0 0 Z" fill="currentColor" stroke="#ffffff" stroke-width="1.3" stroke-linejoin="round"/><circle cx="0" cy="-13.5" r="2.8" fill="#ffffff"/>' },
  { id: 'bus_stop', name: 'バス停（ピンク丸）', cat: '交通・標識', svg: '<circle cx="0" cy="0" r="6" fill="currentColor" stroke="#ffffff" stroke-width="1.6"/><circle cx="0" cy="0" r="2.2" fill="#ffffff"/>' },
  { id: 'bus_pole', name: 'バス停標識', cat: '交通・標識', svg: '<circle cx="0" cy="-3.5" r="4.8" fill="#ffffff" stroke="currentColor" stroke-width="1.8"/><path d="M0 1.3V8M-3.5 8H3.5" stroke="currentColor" stroke-width="1.7"/>' },
  { id: 'route_onigiri', name: '国道（おにぎり）', cat: '交通・標識', isSign: true, svg: '<path d="M-8 -5 Q0 -9 8 -5 Q10 1 0 9 Q-10 1 -8 -5 Z" fill="#ffffff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><text x="0" y="1" text-anchor="middle" font-size="6.5" font-weight="800" fill="currentColor">1</text>' },
  { id: 'route_hexa', name: '県道（ヘキサ）', cat: '交通・標識', isSign: true, svg: '<polygon points="0,-8.5 8,-3.5 8,3.5 0,8.5 -8,3.5 -8,-3.5" fill="#ffffff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><text x="0" y="2.2" text-anchor="middle" font-size="6" font-weight="800" fill="currentColor">21</text>' },
  { id: 'route_exp', name: '高速ナンバリング', cat: '交通・標識', isSign: true, svg: '<rect x="-9" y="-6" width="18" height="12" rx="2.5" fill="currentColor" stroke="#ffffff" stroke-width="1.2"/><text x="0" y="2.3" text-anchor="middle" font-size="6.5" font-weight="800" fill="#ffffff">E1</text>' },
  { id: 'express_ic', name: '都市高速出入口(U)', cat: '交通・標識', viewBox: '-12 -14 24 20', svg: '<path d="M-7 -10 V1 A7 7 0 0 0 7 1 V-10 Z" fill="currentColor" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/><circle cx="0" cy="0.5" r="2.4" fill="#ffffff"/>' },
  { id: 'airport', name: '空港', cat: '交通・標識', svg: '<path d="M0 -7V7M-7 -1L0 -3L7 -1M-3 5L0 4L3 5" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'lighthouse', name: '灯台', cat: '交通・標識', svg: '<circle cx="0" cy="0" r="4" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="0" cy="0" r="1.2" fill="currentColor"/><path d="M0 -8V-5M0 5V8M-8 0H-5M5 0H8" stroke="currentColor" stroke-width="1.3"/>' },
  { id: 'ferry', name: '渡船（フェリー）', cat: '交通・標識', svg: '<path d="M-4 6V-2A4 6 0 0 1 4 -2V6ZM-4 2H4" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'major_port', name: '重要港', cat: '交通・標識', svg: '<path d="M0 -7V6M-3 -4H3M-6 2C-6 6 6 6 6 2M-6 2L-7.5 3.5M6 2L7.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'city_hall', name: '市役所', cat: '官公署', svg: '<circle cx="0" cy="0" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="0" cy="0" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'town_hall', name: '町村役場', cat: '官公署', svg: '<circle cx="0" cy="0" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'pref_office', name: '都道府県庁', cat: '官公署', svg: '<ellipse cx="0" cy="0" rx="8.5" ry="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><ellipse cx="0" cy="0" rx="4.5" ry="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
  { id: 'gov_office', name: '官公署', cat: '官公署', svg: '<circle cx="0" cy="2" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M-2 -3.5L-2 -7.5M2 -3.5L2 -7.5" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'court', name: '裁判所', cat: '官公署', svg: '<path d="M0 -8L6.5 4H-6.5Z M0 4V8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'tax', name: '税務署', cat: '官公署', svg: '<path d="M0 -7L6 0L0 7L-6 0Z M-8 0H8" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'forest_office', name: '森林管理署', cat: '官公署', svg: '<path d="M0 -7V7M-6 -5C-2 -1 2 -1 6 -5M-6 5C-2 1 2 1 6 5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'weather', name: '気象台', cat: '官公署', svg: '<path d="M-7 -5H7M0 -5V7M-7 -7V-3M7 -7V-3" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'fire', name: '消防署', cat: '公共・教育', svg: '<path d="M0 7V0M0 0C0 -4 -5 -4 -5 -7M0 0C0 -4 5 -4 5 -7" fill="none" stroke="currentColor" stroke-width="1.7"/>' },
  { id: 'health', name: '保健所', cat: '公共・教育', svg: '<circle cx="0" cy="0" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M0 -4V4M-4 0H4" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'police', name: '警察署', cat: '公共・教育', svg: '<circle cx="0" cy="0" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M-4.8 -4.8L4.8 4.8M4.8 -4.8L-4.8 4.8" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'koban', name: '交番', cat: '公共・教育', svg: '<path d="M-5.5 -6L5.5 6M5.5 -6L-5.5 6" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'post', name: '郵便局', cat: '公共・教育', svg: '<circle cx="0" cy="0" r="7.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M-4.5 -3H4.5M-4.5 0H4.5M0 0V5" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'hospital', name: '病院', cat: '公共・教育', svg: '<path d="M-6.5 -6.5H6.5V1L0 7.5L-6.5 1Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M0 -3.5V3.5M-3.5 0H3.5" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'school', name: '小中学校', cat: '公共・教育', svg: '<path d="M-6 -4.5H6M0 -7.5V-4.5M-4 -4.5C-2 1 2 4 5.5 6.5M4 -4.5C2 1 -2 4 -5.5 6.5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'highschool', name: '高等学校', cat: '公共・教育', svg: '<circle cx="0" cy="0" r="7.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M-4.5 -3H4.5M0 -5V-3M-3 -3C-1.5 1 1.5 3 4 4.5M3 -3C1.5 1 -1.5 3 -4 4.5" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
  { id: 'university', name: '大学', cat: '公共・教育', svg: '<text x="0" y="-2.5" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor">(大)</text><path d="M-4.5 0H4.5M-3 0C-1.5 3 1.5 5 4 6.5M3 0C1.5 3 -1.5 5 -4 6.5" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
  { id: 'sdf', name: '自衛隊', cat: '官公署', svg: '<path d="M-5 -7V8M-5 -7H5V0H-5M-5 -3.5H5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'elderly', name: '老人ホーム', cat: '公共・教育', svg: '<path d="M-7 0L0 -6.5L7 0M-5 0V6.5H5V0M0 -1V6.5" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'shrine', name: '神社', cat: '文化・史跡', svg: '<path d="M-7 -5.5H7M-5.5 -2H5.5M-4 -5.5V7M4 -5.5V7" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'temple', name: '寺院', cat: '文化・史跡', svg: '<path d="M0 -6.5V6.5M-6.5 0H6.5M0 -6.5H6M0 6.5H-6M-6.5 0V-6M6.5 0V6" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'museum', name: '博物館', cat: '文化・史跡', svg: '<path d="M-7 -2L0 -7L7 -2ZM-6 -2V6M-2 -2V6M2 -2V6M6 -2V6M-8 6H8" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'library', name: '図書館', cat: '文化・史跡', svg: '<path d="M-7 -4L0 -6L7 -4V5L0 3L-7 5ZM0 -6V3" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'monument', name: '記念碑', cat: '文化・史跡', svg: '<path d="M-3 7V-4A3 3 0 0 1 3 -4V7M-5 7H5" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'castle', name: '城跡', cat: '文化・史跡', svg: '<path d="M-6 6V-5H-2V-1H2V-5H6V6Z" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'historic', name: '史跡・名勝', cat: '文化・史跡', svg: '<circle cx="0" cy="-4.5" r="2" fill="currentColor"/><circle cx="-4.5" cy="3.5" r="2" fill="currentColor"/><circle cx="4.5" cy="3.5" r="2" fill="currentColor"/>' },
  { id: 'cemetery', name: '墓地', cat: '文化・史跡', svg: '<path d="M0 -7V6M-6 6H6" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'factory', name: '工場', cat: '産業・測量', svg: '<circle cx="0" cy="0" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M0 -8V-4.5M0 4.5V8M-8 0H-4.5M4.5 0H8M-5.5 -5.5L-3 -3M3 3L5.5 5.5M5.5 -5.5L3 -3M-3 3L-5.5 5.5" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'power', name: '発電所・変電所', cat: '産業・測量', svg: '<circle cx="0" cy="0" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M-4 0H-8V4M4 0H8V-4" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'bank', name: '銀行', cat: '産業・測量', svg: '<path d="M-4 -6H4C6 -3 4 0 5 6H-5C-4 0 -6 -3 -4 -6Z" fill="none" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'triangulation', name: '三角点', cat: '産業・測量', svg: '<path d="M0 -7L7 6H-7Z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="0" cy="1.5" r="1.4" fill="currentColor"/>' },
  { id: 'benchmark', name: '水準点', cat: '産業・測量', svg: '<rect x="-6" y="-6" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="0" cy="0" r="1.6" fill="currentColor"/>' },
  { id: 'onsen', name: '温泉', cat: '自然・植生', svg: '<ellipse cx="0" cy="4.5" rx="6.5" ry="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M-3.5 2C-4.5 -1 -2.5 -3 -3.5 -6M0 2C-1 -1 1 -3 0 -6M3.5 2C2.5 -1 4.5 -3 3.5 -6" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'rice_field', name: '田', cat: '自然・植生', svg: '<path d="M-2.5 -5V5M2.5 -5V5" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'field', name: '畑', cat: '自然・植生', svg: '<path d="M-5 -3L0 3L5 -3" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
  { id: 'orchard', name: '果樹園', cat: '自然・植生', svg: '<circle cx="0" cy="2" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M0 -2.5V-6.5" stroke="currentColor" stroke-width="1.6"/>' },
  { id: 'conifer', name: '針葉樹林', cat: '自然・植生', svg: '<path d="M-4 5L0 -6L4 5M-5.5 5H5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>' },
  { id: 'broadleaf', name: '広葉樹林', cat: '自然・植生', svg: '<circle cx="0" cy="0" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.5 0V5" stroke="currentColor" stroke-width="1.5"/>' }
];

export const TERRAIN_TYPES = {
  sea:      { name: '海・水域',       color: '#bfe4f7', stroke: '#6cbce6' },
  plain:    { name: '低地・平野',     color: '#f2f7e4', stroke: '#cde0a8' },
  park:     { name: '緑地・公園',     color: '#d4edc9', stroke: '#95cf80' },
  urban:    { name: '市街地',         color: '#f7ece6', stroke: '#e5cfc2' },
  hill:     { name: '台地・丘陵',     color: '#f8f0c6', stroke: '#e2ce74' },
  mountain: { name: '低山（標高高）', color: '#f3dec0', stroke: '#d8b27c' },
  high_mt:  { name: '高山（標高最高）', color: '#e6c9a8', stroke: '#c49664' },
  district: { name: '町名・丁目エリア', color: '#fef9c3', stroke: '#eab308', isDistrict: true }
};

export const FONT_OPTIONS = [
  { id: 'default', label: '標準（Noto / Inter）', family: "'Inter', 'Noto Sans JP', sans-serif", weights: [400, 700] },
  { id: 'hiragino_kaku', label: 'ヒラギノ角ゴ ProN', family: '"hiragino-kaku-gothic-pron", sans-serif', weights: [300, 600] },
  { id: 'rodin', label: 'ロダン', family: '"fot-rodin-pron", sans-serif', weights: [600] },
  { id: 'heisei_kaku', label: '平成角ゴシックStd', family: '"heisei-kaku-gothic-std", sans-serif', weights: [300, 700] },
  { id: 'ud_kakugo_sm', label: 'FOT-UD角ゴ_スモール', family: '"fot-udkakugo-small-pr6n", sans-serif', weights: [400] },
  { id: 'byakko', label: 'TAw-白狐楷書_目', family: '"taw-byakkokaisho-eye", sans-serif', weights: [400] },
  { id: 'logona', label: 'VDL ロゴナ', family: '"vdl-logona", sans-serif', weights: [400] },
  { id: 'logog', label: 'VDL ロゴG', family: '"vdl-logog", sans-serif', weights: [400] },
  { id: 'hiragino_mincho', label: 'ヒラギノ明朝', family: '"hiragino-mincho-pron", sans-serif', weights: [300, 600] },
  { id: 'abajimin', label: '味明 Modern 民/EB', family: '"abajiminm-mineb", sans-serif', weights: [400] },
  { id: 'helvetica', label: 'Helvetica', family: '"helvetica-lt-pro", sans-serif', weights: [400, 700] },
  { id: 'din_2014', label: 'DIN 2014', family: '"din-2014", sans-serif', weights: [400, 700] },
  { id: 'din_2014_narrow', label: 'DIN 2014 Narrow', family: '"din-2014-narrow", sans-serif', weights: [400, 700] },
  { id: 'frutiger', label: 'Neue Frutiger World', family: '"neue-frutiger-world", sans-serif', weights: [400, 700] },
  { id: 'frutiger_ultlt', label: 'Frutiger UltraLight', family: '"neue-frutiger-world-ultlt", sans-serif', weights: [100] }
];

export function getFontFamily(fontId) {
  return (FONT_OPTIONS.find(f => f.id === fontId) || FONT_OPTIONS[0]).family;
}
