/**
 * 胜率（equity）计算器 — 蒙特卡洛模拟
 *
 * 纯前端零依赖：用 engine.js 的 eval7 手牌评估器，随机发完剩余牌跑 N 次，
 * 统计你的手牌 vs N 个对手随机手牌的胜率 / 平局 / 权益。
 *
 * 用法：浏览器 window.Equity / Node require('./equity.js')
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    const E = require('./engine.js');
    module.exports = factory(E);
  } else {
    root.Equity = factory(root.Engine);
  }
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // 从剩余牌随机抽 need 张不重复（部分 Fisher-Yates，不改原数组）
  function draw(remaining, need) {
    const tmp = remaining.slice();
    const out = [];
    for (let k = 0; k < need; k++) {
      const j = k + Math.floor(Math.random() * (tmp.length - k));
      const t = tmp[k]; tmp[k] = tmp[j]; tmp[j] = t;
      out.push(tmp[k]);
    }
    return out;
  }

  /**
   * 蒙特卡洛胜率
   * @param {number[]} myHand    我的手牌（2 张，整数 0..51）
   * @param {number[]} community 公共牌（0 / 3 / 4 / 5 张）
   * @param {number}   opponents 对手数量（0..5）
   * @param {number}   iters     迭代次数（默认 1000）
   * @returns {{win:number, tie:number, equity:number, iters:number}}
   */
  function monteCarlo(myHand, community, opponents, iters) {
    iters = iters || 1000;
    if (opponents <= 0) return { win: 1, tie: 0, equity: 1, iters: 1 };

    const known = new Set([...myHand, ...community]);
    const remaining = [];
    for (let c = 0; c < 52; c++) if (!known.has(c)) remaining.push(c);

    const need = opponents * 2 + (5 - community.length);
    let win = 0, tieShare = 0;

    for (let i = 0; i < iters; i++) {
      const drawn = draw(remaining, need);

      const board = community.slice();
      for (let b = 0; b < 5 - community.length; b++) board.push(drawn[opponents * 2 + b]);

      const myScore = E.eval7([...myHand, ...board]);
      let lose = false, tieOpp = 0;
      for (let o = 0; o < opponents; o++) {
        const s = E.eval7([drawn[o * 2], drawn[o * 2 + 1], ...board]);
        const c = E.cmp(s, myScore);
        if (c > 0) lose = true;
        else if (c === 0) tieOpp++;
      }
      if (!lose && tieOpp === 0) win++;
      else if (!lose && tieOpp > 0) tieShare += 1 / (tieOpp + 1);
    }

    return { win: win / iters, tie: tieShare / iters, equity: (win + tieShare) / iters, iters };
  }

  return { monteCarlo };
});
