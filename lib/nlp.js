/**
 * Chinese Sentence Segmentation, Stopword Filtering, Profanity Guard & Keyword Scoring
 * Powered by Node.js built-in Intl.Segmenter('zh-CN') + Custom Speech/Event Lexicon.
 */
"use strict";

const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });

// Custom domain phrases that should stay intact (sorted longest-first at runtime)
const CUSTOM_PHRASES = [
  "独立思考", "拒绝盲从", "拒绝内耗", "停止内耗", "精神内耗", "拒绝焦虑",
  "不做NPC", "不当NPC", "打破惯性", "拒绝躺平", "拒绝摆烂", "勇敢说不",
  "勇敢表达", "大胆发声", "主动发声", "有效沟通", "深度交流", "真诚沟通",
  "走出舒适圈", "打破信息差", "找到节奏", "自我掌控", "掌握主动权", "夺回主动权",
  "盲目跟风", "随大流", "合群焦虑", "同辈压力", "朋辈压力", "考研焦虑",
  "小组作业", "划水摸鱼", "宿舍关系", "社交降级", "浅层社交", "工具人",
  "主体性", "主动权", "执行力", "松弛感", "掌控感", "边界感", "归属感", "价值感",
  "内卷", "躺平", "摆烂", "社恐", "焦虑", "迷茫", "清醒", "自律", "自信", "成长",
  "坚持", "热爱", "自由", "梦想", "未来", "选择", "判断", "思考", "突破", "改变",
  "勇气", "倾听", "陪伴", "理解", "尊重", "真诚", "共鸣", "破圈", "觉醒", "主角",
  "报班", "考研", "考公", "实习", "就业", "毕业", "青春", "大学", "室友", "朋友",
  "做自己", "爱自己", "不盲从", "不跟风", "不内耗", "不将就", "敢拒绝", "有主见",
  "NPC", "EMO", "DDL", "KPI", "AI", "PPT"
].sort((a, b) => b.length - a.length);

// Comprehensive Chinese stopword list (pronouns, auxiliaries, fillers, connectors)
const STOPWORDS = new Set([
  "的", "了", "和", "是", "就", "都", "而", "及", "与", "着", "或", "一个", "没有", "我们", "你们", "他们", "她们",
  "它们", "自己", "什么", "怎么", "为什么", "这样", "那样", "这里", "那里", "现在", "以前", "以后", "时候",
  "可以", "可能", "应该", "需要", "觉得", "感觉", "认为", "以为", "知道", "希望", "想要", "想说", "就是",
  "其实", "真的", "真是", "非常", "特别", "十分", "比较", "有点", "一些", "很多", "好多", "所有", "大家",
  "每个", "每天", "总是", "一直", "经常", "有时", "偶尔", "已经", "曾经", "正在", "马上", "立刻", "突然",
  "因为", "所以", "但是", "可是", "不过", "虽然", "然而", "如果", "只要", "只有", "即使", "哪怕", "而且",
  "并且", "或者", "还是", "还是说", "只是", "不仅", "不但", "然后", "接着", "最后", "总之", "于是", "因此",
  "关于", "对于", "通过", "为了", "按照", "根据", "除了", "包括", "比如", "例如", "好像", "似乎", "仿佛",
  "一样", "一般", "这么", "那么", "多么", "如何", "怎样", "哪里", "哪些", "这个", "那个", "这些", "那些",
  "这种", "那种", "某种", "其他", "别的", "另外", "哈哈", "哈哈哈", "嘿嘿", "嘻嘻", "呵呵", "啊啊", "呜呜",
  "嗯嗯", "好的", "不错", "挺好", "可以的", "还好", "还好吧", "吧", "呢", "啊", "呀", "吗", "嘛", "哦", "噢",
  "啦", "咯", "呗", "哈", "唉", "哎", "哇", "嗯", "哦哦", "不要", "不能", "不会", "不想", "不是", "不用",
  "别再", "不要再", "千万", "一定", "肯定", "必须", "应该要", "去吧", "来吧", "说话", "事情", "东西", "问题",
  "时候", "地方", "方面", "的话", "一下", "一点", "一下子", "越来越", "越来越好", "其实我", "我觉得", "我感觉",
  "一句话", "今天", "明天", "昨天", "今年", "以后", "曾经", "以后要", "让人", "让自己", "别人", "他人", "周围",
  "我要", "我想", "我会", "我能", "更多", "保持", "开始", "变得", "成为", "拥有", "才能", "才会", "能够",
  "总是", "不再", "不要", "好好", "认真", "慢慢", "一点点", "每天", "以后", "之后", "之前", "其实", "本来"
]);

// Basic stage safety profanity / inappropriate words filter (expandable in Admin Console)
const DEFAULT_BLOCKED_WORDS = [
  "傻逼", "傻B", "操你", "草泥马", "妈的", "他妈", "尼玛", "滚蛋", "去死", "脑残", "智障", "废物", "垃圾老师", "煞笔", "sb", "cnm", "nmsl", "tmd"
];

function checkProfanity(text, extraBlocked = []) {
  const lower = String(text || "").toLowerCase().replace(/\s+/g, "");
  const list = [...DEFAULT_BLOCKED_WORDS, ...extraBlocked];
  for (const bad of list) {
    const cleanBad = String(bad || "").trim().toLowerCase();
    if (cleanBad && lower.includes(cleanBad)) {
      return { blocked: true, matched: bad };
    }
  }
  return { blocked: false, matched: null };
}

/**
 * Extract clean keywords from a single Chinese/mixed sentence.
 * Caps duplicate contribution per sentence to prevent 1 user from hijacking frequency.
 */
function extractKeywordsFromSentence(sentence, customHiddenSet = new Set()) {
  if (!sentence) return [];
  const raw = String(sentence).trim();
  if (!raw) return [];

  const found = [];
  let remaining = raw;

  // Step 1: Match domain-specific multi-char phrases first (case-insensitive for ASCII)
  for (const phrase of CUSTOM_PHRASES) {
    const isAscii = /^[A-Za-z0-9]+$/.test(phrase);
    const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), isAscii ? "gi" : "g");
    const matches = remaining.match(re);
    if (matches && matches.length > 0) {
      const normalized = isAscii ? phrase.toUpperCase() : phrase;
      if (!customHiddenSet.has(normalized)) {
        // Cap repeated hits within the same sentence to 1 for fair voting
        found.push(normalized);
      }
      remaining = remaining.replace(re, " ");
    }
  }

  // Step 2: Run Node.js Intl.Segmenter on remaining text
  const seenInSentence = new Set(found);
  for (const seg of segmenter.segment(remaining)) {
    if (!seg.isWordLike) continue;
    let w = seg.segment.trim();
    if (!w) continue;

    // Uppercase short ASCII acronyms (e.g. npc -> NPC)
    if (/^[A-Za-z0-9]{2,12}$/.test(w)) {
      w = w.toUpperCase();
    } else if (/^[\u4e00-\u9fa5]+$/.test(w)) {
      // Drop 1-char Chinese words (usually noisy in word clouds)
      if (w.length < 2) continue;
    } else {
      // Skip pure numbers or weird symbols
      if (/^\d+$/.test(w) || w.length < 2) continue;
    }

    if (STOPWORDS.has(w) || customHiddenSet.has(w)) continue;
    if (!seenInSentence.has(w)) {
      seenInSentence.add(w);
      found.push(w);
    }
  }

  return found;
}

/**
 * Aggregate approved messages into ranked keywords + example sentence IDs for interactive drill-down.
 */
function buildWordCloudData(messages, hiddenWords = []) {
  const hiddenSet = new Set(hiddenWords.map((w) => String(w).trim()).filter(Boolean));
  const freqMap = new Map();

  for (const msg of messages) {
    if (msg.status !== "approved") continue;
    const keywords = extractKeywordsFromSentence(msg.text, hiddenSet);
    for (const word of keywords) {
      let entry = freqMap.get(word);
      if (!entry) {
        entry = { word, count: 0, messageIds: [] };
        freqMap.set(word, entry);
      }
      entry.count += 1;
      entry.messageIds.push(msg.id);
    }
  }

  const ranked = Array.from(freqMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.word.length - a.word.length;
  });

  return ranked.slice(0, 90);
}

module.exports = {
  checkProfanity,
  extractKeywordsFromSentence,
  buildWordCloudData,
  DEFAULT_BLOCKED_WORDS
};
