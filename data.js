/**
 * GTO 翻前训练器 — 数据层 v2
 *
 * 功能：
 *   1. 生成 169 手牌（13 对子 + 78 同花 + 78 非同花）
 *   2. 解析范围字符串（"66+, A2s+, KTo+, 98s, JJ-88"）→ 手牌集合
 *   3. 四个翻前 spot 的参考范围（6max, 100bb, 无抽水）
 *
 * ⚠️ 范围数据为【参考范围】，基于公开 GTO 解整理。
 *    请按你自己的 solver（GTO Wizard / PioSOLVER / GTO+）微调：
 *    直接改下面 SPOTS 里各 scenario 的 ranges 字符串即可。
 *
 * 用法：
 *   浏览器：<script src="data.js"></script> → window.GTO
 *   Node：  const GTO = require('./data.js')
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.GTO = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANKS = '23456789TJQKA';          // 2..A
  const SUITS = ['♠', '♥', '♦', '♣'];
  const rankVal = (r) => RANKS.indexOf(r) + 2;  // 2..14

  // 6max 位置
  const POSITIONS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'];

  // 位置全称/中文（用于术语提示）
  const POSITION_INFO = {
    UTG: { full: 'Under the Gun', zh: '枪口位：大盲后第一个行动，最早位置（最差）' },
    HJ:  { full: 'Hijack', zh: '劫位：UTG 之后、CO 之前' },
    CO:  { full: 'Cutoff', zh: '关煞位：庄家(按钮)右手边，倒数第二个行动' },
    BTN: { full: 'Button', zh: '庄位/按钮位：翻牌后最后行动，最佳位置' },
    SB:  { full: 'Small Blind', zh: '小盲注：庄家左手边，翻前被迫下小盲' },
    BB:  { full: 'Big Blind', zh: '大盲注：小盲左手边，翻前被迫下大盲' },
  };

  // ---------- 1. 169 手牌 ----------
  function allHands169() {
    const hands = [];
    for (let i = 0; i < 13; i++) hands.push(RANKS[i] + RANKS[i]);      // 对子
    for (let i = 1; i < 13; i++) {                                     // 同花/非同花
      for (let j = 0; j < i; j++) {
        hands.push(RANKS[i] + RANKS[j] + 's');
        hands.push(RANKS[i] + RANKS[j] + 'o');
      }
    }
    return hands;
  }

  // ---------- 2. 范围字符串解析 ----------
  // 支持："22+" / "A2s+" / "KTo+" / "98s" / "TT" / "JJ-88"(对子区间)
  function parseRange(str) {
    const set = new Set();
    if (!str) return set;
    for (let raw of String(str).split(',')) {
      const p = raw.trim();
      if (!p) continue;
      // 对子区间 "JJ-88" → 88,99,TT,JJ
      let m = p.match(/^([2-9TJQKA])\1-([2-9TJQKA])\2$/);
      if (m) {
        const a = rankVal(m[1]), b = rankVal(m[2]);
        const hi = Math.max(a, b), lo = Math.min(a, b);
        for (let i = lo; i <= hi; i++) set.add(RANKS[i - 2] + RANKS[i - 2]);
        continue;
      }
      if (p.endsWith('+')) {
        const core = p.slice(0, -1);
        if (core.length === 2 && core[0] === core[1]) {
          // 对子 "22+" → 22..AA
          for (let i = rankVal(core[0]); i <= 14; i++) set.add(RANKS[i - 2] + RANKS[i - 2]);
        } else if (core.length === 3) {
          // "K9s+" / "KTo+"：高牌 core[0]，低牌从 core[1] 起
          const hi = core[0], lo = core[1], t = core[2];
          const hiV = rankVal(hi), loV = rankVal(lo);
          if (hiV <= loV) continue;
          for (let i = loV; i < hiV; i++) set.add(hi + RANKS[i - 2] + t);
        }
      } else {
        if (p.length === 2 && p[0] === p[1]) set.add(p);   // 对子 "TT"
        else if (p.length === 3) set.add(p);                // "AKs" / "KTo"
      }
    }
    return set;
  }

  // ---------- 3. 组合数 ----------
  function combosOf(hand) {
    if (hand.length === 2) return 6;      // 对子
    return hand[2] === 's' ? 4 : 12;      // 同花 / 非同花
  }
  function rangePercent(set) {
    let c = 0;
    for (const h of set) c += combosOf(h);
    return c / 1326;
  }

  // ---------- 4. 翻前 Spot 定义（可自行修改 ranges） ----------
  // actions 顺序即优先级：靠前的动作先判定，重叠手牌归靠前动作
  const SPOTS = [
    {
      id: 'rfi', icon: '🃏', label: '开池加注',
      question: '前面无人加注，你在该位置是否加注开池？',
      actions: ['raise', 'fold'],
      actionNames: { raise: '加注', fold: '弃牌' },
      scenarios: [
        { key: 'UTG', label: 'UTG', hint: '枪口位', ranges: { raise: '66+, A2s+, K9s+, Q9s+, J9s+, T9s, 98s, 87s, ATo+, KJo+' } },
        { key: 'HJ', label: 'HJ', hint: '劫位', ranges: { raise: '55+, A2s+, K8s+, Q8s+, J8s+, T8s+, 98s, 87s, 76s, ATo+, KJo+, QJo' } },
        { key: 'CO', label: 'CO', hint: '关煞位', ranges: { raise: '22+, A2s+, K7s+, Q8s+, J8s+, T8s+, 98s, 87s, 76s, 65s, A9o+, K9o+, Q9o+, J9o+, T9o' } },
        { key: 'BTN', label: 'BTN', hint: '庄位', ranges: { raise: '22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 97s+, 86s+, 76s, 65s, 54s, A2o+, K8o+, Q9o+, J9o+, T8o+, 98o' } },
      ],
    },
    {
      id: 'vs_open', icon: '⚔️', label: '面对加注',
      question: '对手加注后，你 3-bet / 跟注 / 弃牌？',
      actions: ['3bet', 'call', 'fold'],
      actionNames: { '3bet': '3-bet', call: '跟注', fold: '弃牌' },
      scenarios: [
        { key: 'vs_EP', label: 'vs 前位(UTG/HJ)加注', hint: '你在 CO/BTN', ranges: { '3bet': 'QQ+, AKs, AKo', call: 'JJ-88, AQs, KQs, AQo' } },
        { key: 'vs_CO', label: 'vs CO 加注', hint: '你在 BTN', ranges: { '3bet': 'JJ+, AKs, AKo, AQs', call: 'TT-77, KQs, AJs, ATs, KJs, AQo, KQo' } },
      ],
    },
    {
      id: 'blind_def', icon: '🛡️', label: '盲注防守',
      question: '你在盲注，如何防守对方的加注？',
      actions: ['3bet', 'call', 'fold'],
      actionNames: { '3bet': '3-bet', call: '跟注', fold: '弃牌' },
      scenarios: [
        { key: 'BB_vs_BTN', label: 'BB vs BTN 加注', hint: '大盲防守庄位偷盲', ranges: { '3bet': 'QQ+, AKs, AKo, AQs, KQs, A5s, A4s, A3s, A2s', call: '22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K8o+, Q9o+, J9o+, T8o+, 98o' } },
        { key: 'BB_vs_SB', label: 'BB vs SB 加注', hint: '大盲对小盲', ranges: { '3bet': 'TT+, AKs, AKo, AQs, KQs, A5s, A4s, A3s', call: '22+, A2s+, K2s+, Q6s+, J7s+, T7s+, 97s+, 87s, 76s, A2o+, K9o+, Q9o+, J9o+, T9o' } },
      ],
    },
    {
      id: 'vs_3bet', icon: '🎯', label: '面对 3-bet',
      question: '你开池后被 3-bet，如何应对？',
      actions: ['4bet', 'call', 'fold'],
      actionNames: { '4bet': '4-bet', call: '跟注', fold: '弃牌' },
      scenarios: [
        { key: 'OOP', label: '前位开池，被后位 3-bet', hint: '你 UTG/HJ 开池，无位置', ranges: { '4bet': 'QQ+, AKs, AKo', call: 'JJ-99, AQs, KQs, AJs, ATs, AQo' } },
        { key: 'IP', label: '后位开池，被盲注 3-bet', hint: '你 CO/BTN 开池，有位置', ranges: { '4bet': 'QQ+, AKs, AKo, AQs', call: 'JJ-88, KQs, AJs, ATs, KJs, QJs, AQo, KQo' } },
      ],
    },
  ];

  // 预解析缓存
  const parsedSpots = {};
  for (const spot of SPOTS) {
    parsedSpots[spot.id] = {};
    for (const sc of spot.scenarios) {
      parsedSpots[spot.id][sc.key] = {};
      for (const act of spot.actions) {
        if (sc.ranges[act]) parsedSpots[spot.id][sc.key][act] = parseRange(sc.ranges[act]);
      }
    }
  }

  function getSpot(id) { return SPOTS.find((s) => s.id === id); }

  // 判定某手在某 spot/scenario 下的正确动作（fold 为兜底）
  function actionFor(spotId, scenarioKey, hand) {
    const spot = getSpot(spotId);
    if (!spot) return 'fold';
    const sc = spot.scenarios.find((s) => s.key === scenarioKey);
    if (!sc) return 'fold';
    for (const act of spot.actions) {
      const set = parsedSpots[spotId][scenarioKey][act];
      if (set && set.has(hand)) return act;
    }
    return 'fold';
  }

  // 某 scenario 某动作的组合数
  function actionCombos(spotId, scenarioKey, act) {
    const set = parsedSpots[spotId][scenarioKey][act];
    if (!set) return 0;
    let c = 0;
    for (const h of set) c += combosOf(h);
    return c;
  }

  // ---------- 5. 术语表 ----------
  const GLOSSARY = [
    {
      group: '位置',
      terms: [
        { abbr: 'UTG', full: 'Under the Gun', zh: '枪口位：大盲后第一个行动，最早位置（最差）' },
        { abbr: 'HJ',  full: 'Hijack', zh: '劫位：UTG 之后、CO 之前' },
        { abbr: 'CO',  full: 'Cutoff', zh: '关煞位：庄家(按钮)右手边，倒数第二个行动' },
        { abbr: 'BTN', full: 'Button', zh: '庄位/按钮位：翻牌后最后行动，最佳位置' },
        { abbr: 'SB',  full: 'Small Blind', zh: '小盲注：庄家左手边，翻前被迫下小盲' },
        { abbr: 'BB',  full: 'Big Blind', zh: '大盲注：小盲左手边，翻前被迫下大盲' },
      ],
    },
    {
      group: '行动',
      terms: [
        { abbr: 'RFI', full: 'Raise First In', zh: '开池加注：前面无人加注时，第一个加注进池' },
        { abbr: '3-bet', full: 'Third Bet', zh: '第三次下注：对一次加注的再加注' },
        { abbr: '4-bet', full: 'Fourth Bet', zh: '第四次下注：对 3-bet 的再加注' },
        { abbr: 'Call', full: 'Call', zh: '跟注：支付当前下注额继续' },
        { abbr: 'Fold', full: 'Fold', zh: '弃牌：放弃本手牌' },
        { abbr: 'Raise', full: 'Raise', zh: '加注：提高当前下注额' },
        { abbr: 'Limp', full: 'Limp In', zh: '溜入：只平跟大盲进池，不加注' },
        { abbr: 'Squeeze', full: 'Squeeze', zh: '挤压：有人加注且有人跟注后的 3-bet' },
      ],
    },
    {
      group: '核心概念',
      terms: [
        { abbr: 'GTO', full: 'Game Theory Optimal', zh: '博弈论最优：不可被对手剥削的策略' },
        { abbr: 'EV', full: 'Expected Value', zh: '期望值：长期平均每手的收益/损失' },
        { abbr: 'Range', full: 'Range', zh: '范围：某局面下(对手)可能持有的起手牌集合' },
        { abbr: 'Combo', full: 'Combination', zh: '组合：一手牌的具体张数（对子6、同花4、非同花12）' },
        { abbr: 'ICM', full: 'Independent Chip Model', zh: '独立筹码模型：锦标赛中筹码→奖金价值换算' },
        { abbr: 'SPR', full: 'Stack-to-Pot Ratio', zh: '筹码底池比：剩余筹码 ÷ 底池' },
        { abbr: 'MDF', full: 'Minimum Defense Frequency', zh: '最小防守频率：不被任意诈唬剥削的最少防守比例' },
        { abbr: 'Equity', full: 'Equity', zh: '胜率/权益：长期应得的底池份额' },
      ],
    },
    {
      group: '赛制',
      terms: [
        { abbr: '6-max', full: 'Six Handed', zh: '六人桌（本训练器默认）' },
        { abbr: 'FR', full: 'Full Ring', zh: '满员桌（通常 9 人）' },
        { abbr: 'HU', full: 'Heads Up', zh: '单挑：一对一' },
        { abbr: 'MTT', full: 'Multi-Table Tournament', zh: '多桌锦标赛' },
        { abbr: 'SNG', full: 'Sit and Go', zh: '坐满即开的单桌锦标赛' },
        { abbr: 'Cash', full: 'Cash Game', zh: '现金局：筹码即真钱，可随时离桌' },
      ],
    },
  ];

  return {
    RANKS, SUITS, POSITIONS, POSITION_INFO, rankVal,
    allHands169, parseRange, combosOf, rangePercent,
    SPOTS, getSpot, actionFor, actionCombos, parsedSpots, GLOSSARY,
  };
});
