const DRAFT = 'https://json-schema.org/draft/2020-12/schema';

export const FENCING_SCHEMA = {
  $schema: DRAFT,
  type: 'object',
  additionalProperties: false,
  required: ['weapon', 'hand'],
  properties: {
    weapon: { enum: ['foil', 'epee', 'sabre'] },
    hand: { enum: ['left', 'right'] },
    grip: { enum: ['french', 'pistol'] },
    lvl: { type: 'string', maxLength: 80 },
  },
  allOf: [
    {
      if: { type: 'object', properties: { weapon: { enum: ['foil', 'epee'] } }, required: ['weapon'] },
      then: { required: ['grip'] },
    },
    {
      if: { type: 'object', properties: { weapon: { const: 'sabre' } }, required: ['weapon'] },
      then: {
        type: 'object',
        additionalProperties: false,
        required: ['weapon', 'hand'],
        properties: {
          weapon: { enum: ['sabre'] },
          hand: { enum: ['left', 'right'] },
          lvl: { type: 'string', maxLength: 80 },
        },
      },
    },
  ],
};

export const BADMINTON_SCHEMA = {
  $schema: DRAFT,
  type: 'object',
  additionalProperties: false,
  required: ['level', 'style', 'hand', 'usualTension', 'mainRacket'],
  properties: {
    level: { type: 'integer', minimum: 1, maximum: 5 },
    style: { type: 'string', maxLength: 64 },
    hand: { enum: ['left', 'right'] },
    usualTension: { type: 'string', maxLength: 32 },
    mainRacket: { type: 'string', maxLength: 128 },
  },
};

const CLOSED_SCHEMA = {
  $schema: DRAFT,
  type: 'object',
  additionalProperties: false,
  properties: {
    note: { type: 'string', maxLength: 80 },
  },
};

export const BADMINTON_LEVELS: Record<string, string> = {
  '1': '刚入门',
  '2': '能打回合',
  '3': '业余中级',
  '4': '业余高级',
  '5': '高水平',
};

export interface CatalogSport {
  id: string;
  nameZh: string;
  nameEn: string;
  open: boolean;
  sortOrder: number;
  iconKey: string;
}

export const CATALOG: readonly CatalogSport[] = [
  { id: 'fencing', nameZh: '击剑', nameEn: 'Fencing', open: true, sortOrder: 10, iconKey: 'weapon' },
  { id: 'badminton', nameZh: '羽毛球', nameEn: 'Badminton', open: true, sortOrder: 20, iconKey: 'badminton' },
  { id: 'archery', nameZh: '射箭', nameEn: 'Archery', open: false, sortOrder: 30, iconKey: 'archery' },
  { id: 'golf', nameZh: '高尔夫', nameEn: 'Golf', open: false, sortOrder: 40, iconKey: 'golf' },
  { id: 'basketball', nameZh: '篮球', nameEn: 'Basketball', open: false, sortOrder: 50, iconKey: 'basketball' },
  { id: 'soccer', nameZh: '足球', nameEn: 'Soccer', open: false, sortOrder: 60, iconKey: 'soccer' },
  { id: 'tennis', nameZh: '网球', nameEn: 'Tennis', open: false, sortOrder: 70, iconKey: 'tennis' },
  { id: 'running', nameZh: '跑步', nameEn: 'Running', open: false, sortOrder: 80, iconKey: 'shoe' },
  { id: 'swimming', nameZh: '游泳', nameEn: 'Swimming', open: false, sortOrder: 90, iconKey: 'swimming' },
  { id: 'ski', nameZh: '滑雪', nameEn: 'Skiing', open: false, sortOrder: 100, iconKey: 'ski' },
  { id: 'boxing', nameZh: '拳击', nameEn: 'Boxing', open: false, sortOrder: 110, iconKey: 'boxing' },
  { id: 'climbing', nameZh: '攀岩', nameEn: 'Climbing', open: false, sortOrder: 120, iconKey: 'climbing' },
  { id: 'cycling', nameZh: '骑行', nameEn: 'Cycling', open: false, sortOrder: 130, iconKey: 'cycling' },
];

export function profileSchemaFor(sportId: string): unknown {
  if (sportId === 'fencing') return FENCING_SCHEMA;
  if (sportId === 'badminton') return BADMINTON_SCHEMA;
  return CLOSED_SCHEMA;
}

export interface GuideBlock {
  what: string;
  who: string;
  types: { name: string; summary: string }[];
  cost: { item: string; range: string }[];
  faq: { question: string; answer: string }[];
}

const FENCING_ZH: GuideBlock = {
  what: '对抗性运动，分花剑、重剑、佩剑三个剑种，讲究距离、时机和判断。青少年参与人数增长很快。',
  who: '6岁以上即可开始，锻炼反应、专注和协调。',
  types: [
    { name: '花剑', summary: '只能刺，有效部位为躯干' },
    { name: '重剑', summary: '只能刺，全身有效' },
    { name: '佩剑', summary: '可劈可刺，腰部以上有效' },
  ],
  cost: [
    { item: '体验课', range: '¥150–300/次' },
    { item: '入门防护装备', range: '¥2,000–3,500' },
    { item: '课程（每周2次）', range: '¥2,000–4,000/月' },
    { item: '参赛装备升级', range: '¥4,000–7,000' },
  ],
  faq: [
    { question: '几岁可以开始？', answer: '一般6–7岁，以兴趣和基础步法为主。' },
    { question: '体验课要买装备吗？', answer: '多数俱乐部提供公用装备，确定长期练再买。' },
    { question: '孩子长得快会不会浪费？', answer: '平台记录身高变化，提醒换码，旧装备可折价回收。' },
  ],
};

const FENCING_EN: GuideBlock = {
  what: 'A combat sport with foil, epee, and sabre. Distance, timing, and judgment decide the touch. Youth participation is growing quickly.',
  who: 'Children can start from age 6. It trains reaction, focus, and coordination.',
  types: [
    { name: 'Foil', summary: 'Thrusts only. The valid target is the torso.' },
    { name: 'Epee', summary: 'Thrusts only. The whole body is a valid target.' },
    { name: 'Sabre', summary: 'Cuts and thrusts. The target is above the waist. Sabre uses its own grip, so grip is not collected.' },
  ],
  cost: [
    { item: 'Trial lesson', range: '¥150–300 each' },
    { item: 'Starter protective kit', range: '¥2,000–3,500' },
    { item: 'Coaching, twice a week', range: '¥2,000–4,000 per month' },
    { item: 'Competition kit upgrade', range: '¥4,000–7,000' },
  ],
  faq: [
    { question: 'What age can a child start?', answer: 'Usually 6 or 7, with the focus on interest and basic footwork.' },
    { question: 'Do I need my own kit for a trial?', answer: 'Most clubs lend shared kit. Buy your own once training becomes regular.' },
    { question: 'Will fast growth waste the kit?', answer: 'Height history drives size reminders, and outgrown kit can be traded in.' },
  ],
};

const BADMINTON_ZH: GuideBlock = {
  what: '国内参与人数最多的运动之一。上手快、社交性强，球拍重量、平衡点和穿线磅数决定手感。',
  who: '从孩子到中老年都适合，业余球友每周平均打 2–3 次，是使用频率最高的运动之一。',
  types: [
    { name: '单打', summary: '全场跑动，体能要求高' },
    { name: '双打', summary: '前后场轮转，业余最常见' },
    { name: '混双', summary: '一男一女，前场多由女生负责' },
  ],
  cost: [
    { item: '球拍', range: '¥400–1,800' },
    { item: '羽毛球（每月）', range: '¥100–400' },
    { item: '穿线（每 6 周）', range: '¥60–150' },
    { item: '订场（每次）', range: '¥60–120' },
  ],
  faq: [
    { question: '新手第一支拍子买多少钱的？', answer: '¥400–800 的入门拍就够了，选 4U、均衡、中杆偏软的，容错高。' },
    { question: '磅数拉多少？', answer: '入门 22–24 磅，业余 3 级左右 24–26 磅。磅数高不等于有力，过高反而伤手腕。' },
    { question: '多久要重新穿线？', answer: '每周打 3 次的球友，一般 4–6 周重穿一次；线断了或者声音发闷就该换了。' },
    { question: '羽毛球鞋必须买吗？', answer: '必须。跑鞋鞋底软、侧向支撑弱，急停容易崴脚。' },
  ],
};

const BADMINTON_EN: GuideBlock = {
  what: 'One of the most played sports in China. It is quick to learn and social. Racket weight, balance, and string tension decide the feel.',
  who: 'It suits children through older adults. Club players typically play two or three times a week.',
  types: [
    { name: 'Singles', summary: 'Full-court movement and higher fitness demand.' },
    { name: 'Doubles', summary: 'Front-and-back rotation. The most common club format.' },
    { name: 'Mixed doubles', summary: 'One man and one woman. The front court is often the woman’s.' },
  ],
  cost: [
    { item: 'Racket', range: '¥400–1,800' },
    { item: 'Shuttles per month', range: '¥100–400' },
    { item: 'Restringing every 6 weeks', range: '¥60–150' },
    { item: 'Court per session', range: '¥60–120' },
  ],
  faq: [
    { question: 'How much should a first racket cost?', answer: '¥400–800 is enough. Choose a 4U even-balance frame with a slightly flexible shaft.' },
    { question: 'What tension should I use?', answer: 'Beginners: 22–24 lb. Around level 3: 24–26 lb. Higher tension is not more power and can hurt the wrist.' },
    { question: 'How often should strings be replaced?', answer: 'Players who play three times a week usually restring every 4–6 weeks, or sooner if a string breaks or sounds dull.' },
    { question: 'Are badminton shoes required?', answer: 'Yes. Running shoes are soft sideways and make ankle rolls more likely on a hard stop.' },
  ],
};

const ARCHERY_ZH: GuideBlock = {
  what: '用弓把箭射向靶心，比拼稳定、专注和动作一致性。奥运项目使用反曲弓。',
  who: '8岁以上即可开始，对体能要求不高，适合儿童、成人和中老年。',
  types: [
    { name: '反曲弓', summary: '奥运项目用弓，需要瞄准器、稳定杆等配件' },
    { name: '复合弓', summary: '带滑轮，省力、精度高' },
    { name: '传统弓', summary: '无瞄准器，靠本能射击' },
  ],
  cost: [
    { item: '体验课', range: '¥100–200/次' },
    { item: '入门反曲弓套装', range: '¥1,500–3,000' },
    { item: '课程（每周2次）', range: '¥1,500–3,000/月' },
    { item: '比赛级器材', range: '¥10,000 以上' },
  ],
  faq: [
    { question: '新手磅数选多少？', answer: '儿童一般10–18磅，成人18–26磅，过重会导致动作变形。' },
    { question: '弓长怎么选？', answer: '按拉距：约60cm选66寸，66–71cm选68寸，更长选70寸。' },
    { question: '箭为什么要选硬度？', answer: '硬度要和磅数、拉距匹配，否则箭飞行不稳。' },
  ],
};

const ARCHERY_EN: GuideBlock = {
  what: 'Archery scores how steadily you can repeat the same shot. Olympic competition uses a recurve bow.',
  who: 'Children can start from about age 8. The fitness demand is modest, so it suits children, adults, and older players.',
  types: [
    { name: 'Recurve', summary: 'The Olympic bow, with a sight, stabilizers, and matched arrows.' },
    { name: 'Compound', summary: 'Cams reduce holding weight and raise precision.' },
    { name: 'Traditional', summary: 'No sight. Aiming is learned by feel.' },
  ],
  cost: [
    { item: 'Trial lesson', range: '¥100–200 each' },
    { item: 'Starter recurve set', range: '¥1,500–3,000' },
    { item: 'Coaching, twice a week', range: '¥1,500–3,000 per month' },
    { item: 'Competition equipment', range: '¥10,000 and up' },
  ],
  faq: [
    { question: 'What draw weight should a beginner use?', answer: 'Children usually start at 10–18 lb and adults at 18–26 lb. Too much weight breaks form.' },
    { question: 'How do I choose bow length?', answer: 'About 60 cm of draw length suits 66 inches, 66–71 cm suits 68 inches, and longer draws suit 70 inches.' },
    { question: 'Why does arrow spine matter?', answer: 'Spine has to match draw weight and draw length, or the arrow will not fly straight.' },
  ],
};

const GUIDES: Record<string, { 'zh-CN': GuideBlock; en: GuideBlock }> = {
  fencing: { 'zh-CN': FENCING_ZH, en: FENCING_EN },
  badminton: { 'zh-CN': BADMINTON_ZH, en: BADMINTON_EN },
  archery: { 'zh-CN': ARCHERY_ZH, en: ARCHERY_EN },
};

export function guideFor(sport: CatalogSport, locale: 'zh-CN' | 'en'): GuideBlock {
  const custom = GUIDES[sport.id]?.[locale];
  if (custom) return custom;
  if (locale === 'en') {
    return {
      what: `${sport.nameEn} is in the catalog and is not open yet.`,
      who: 'Players will get a full guide when the sport opens.',
      types: [{ name: sport.nameEn, summary: 'Formats are published at opening.' }],
      cost: [{ item: 'Intro session', range: 'Published at opening' }],
      faq: [
        {
          question: 'When does it open?',
          answer: 'Use notify-me. Opening notices go out by push and the in-app inbox only, never by SMS.',
        },
      ],
    };
  }
  return {
    what: `${sport.nameZh}已列入目录，暂未开放。`,
    who: '开放后会补齐适合人群与入门说明。',
    types: [{ name: sport.nameZh, summary: '项目形式在开放时公布。' }],
    cost: [{ item: '体验', range: '开放时公布' }],
    faq: [{ question: '什么时候开放？', answer: '点“开放时通知我”。开放通知只走推送和应用内收件箱，不发短信。' }],
  };
}

export const BADMINTON_SCALE_ID = '00000000-0000-4000-8000-0000000000b1';
