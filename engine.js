/**
 * 6max 牌局引擎 + 手牌评估器（纯逻辑，无 UI）
 *
 * 卡牌：整数 0..51；rank = c % 13 (0=2..12=A)，suit = floor(c/13) (0♠ 1♥ 2♦ 3♣)
 * 筹码：整数 chip，BB=2、SB=1、初始 stack=200（=100bb）
 * 下注尺（固定）：开池 5（2.5bb）、加注 3x、翻后 bet=2/3 底池
 *
 * 用法：浏览器 window.Engine / Node require('./engine.js')
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANKS = '23456789TJQKA';
  const SUITS = '♠♥♦♣';
  const rankOf = (c) => c % 13;
  const suitOf = (c) => Math.floor(c / 13);
  const cardStr = (c) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];
  const round1 = (x) => Math.round(x * 10) / 10;

  // ---------- 牌堆 ----------
  function newDeck() { const d = []; for (let i = 0; i < 52; i++) d.push(i); return d; }
  function shuffle(arr, rng) {
    rng = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  // 两手牌的标准标签 "AKs"/"AKo"/"AA"
  function holeLabel(c1, c2) {
    const r1 = c1 % 13, r2 = c2 % 13;
    if (r1 === r2) return RANKS[r1] + RANKS[r1];
    const hi = Math.max(r1, r2), lo = Math.min(r1, r2);
    const suited = Math.floor(c1 / 13) === Math.floor(c2 / 13);
    return RANKS[hi] + RANKS[lo] + (suited ? 's' : 'o');
  }

  // ---------- 手牌评估（分数数组，字典序比大小） ----------
  function cmp(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] || 0, y = b[i] || 0;
      if (x !== y) return x - y;
    }
    return 0;
  }
  function eval5(cards) {
    const ranks = cards.map((c) => c % 13).sort((a, b) => b - a);
    const flush = cards.every((c) => Math.floor(c / 13) === Math.floor(cards[0] / 13));
    const uniq = [...new Set(ranks)].sort((a, b) => b - a);
    let straight = false, high = -1;
    if (uniq.length === 5) {
      if (uniq[0] - uniq[4] === 4) { straight = true; high = uniq[0]; }
      else if (uniq[0] === 12 && uniq[1] === 3) { straight = true; high = 3; } // A-5 轮子顺
    }
    const cnt = {};
    for (const r of ranks) cnt[r] = (cnt[r] || 0) + 1;
    const g = Object.entries(cnt).map(([r, c]) => [+r, c]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    if (straight && flush) return [8, high];
    if (g[0][1] === 4) return [7, g[0][0], g[1][0]];
    if (g[0][1] === 3 && g[1][1] === 2) return [6, g[0][0], g[1][0]];
    if (flush) return [5, ...ranks];
    if (straight) return [4, high];
    if (g[0][1] === 3) return [3, g[0][0], ...ranks.filter((r) => r !== g[0][0]).slice(0, 2)];
    if (g[0][1] === 2 && g[1][1] === 2) return [2, Math.max(g[0][0], g[1][0]), Math.min(g[0][0], g[1][0]), g[2][0]];
    if (g[0][1] === 2) return [1, g[0][0], ...ranks.filter((r) => r !== g[0][0]).slice(0, 3)];
    return [0, ...ranks];
  }
  function eval7(c7) {
    let best = null;
    for (let a = 0; a < 3; a++)
      for (let b = a + 1; b < 4; b++)
        for (let c = b + 1; c < 5; c++)
          for (let d = c + 1; d < 6; d++)
            for (let e = d + 1; e < 7; e++) {
              const s = eval5([c7[a], c7[b], c7[c], c7[d], c7[e]]);
              if (!best || cmp(s, best) > 0) best = s;
            }
    return best;
  }
  // 任意张数(5/6/7)选最佳 5 张
  function evalBest(cards) {
    if (cards.length === 5) return eval5(cards);
    if (cards.length === 6) {
      let best = null;
      for (let i = 0; i < 6; i++) {
        const five = cards.filter((_, idx) => idx !== i);
        const s = eval5(five);
        if (!best || cmp(s, best) > 0) best = s;
      }
      return best;
    }
    return eval7(cards);
  }
  const HAND_NAMES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
  const handName = (score) => HAND_NAMES[score[0]];

  // ---------- Game ----------
  class Game {
    constructor(opts = {}) {
      this.seats = 6;
      this.sb = 1;         // 0.5bb
      this.bb = 2;         // 1bb
      this.stack = opts.stack ?? 200;  // 100bb
      this.userSeat = opts.userSeat ?? 0;
      this.rng = opts.rng || Math.random;  // 可注入随机源(测试可复现)
      this.button = 0;
      this.reset();
    }
    reset() {
      this.seat = [];
      for (let i = 0; i < this.seats; i++) {
        this.seat[i] = { stack: this.stack, hand: [], folded: false, allIn: false, streetBet: 0, totalBet: 0 };
      }
      this.community = [];
      this.street = 0;
      this.currentBet = 0;
      this.toAct = -1;
      this.acted = new Set();
      this.history = [];
      this.deck = [];
      this.deckPtr = 0;
      this.over = false;
      this.result = null;
    }

    // 位置名（相对按钮）
    positionOf(seatIdx) {
      const rel = (seatIdx - this.button + this.seats) % this.seats;
      return ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'][rel];
    }

    pot() { return this.seat.reduce((a, s) => a + s.totalBet, 0); }

    notFolded() { return this.seat.map((s, i) => i).filter((i) => !this.seat[i].folded); }
    activePlayers() { return this.seat.map((s, i) => i).filter((i) => !this.seat[i].folded && !this.seat[i].allIn); }

    startHand() {
      for (let i = 0; i < this.seats; i++) {
        this.seat[i].hand = [];
        this.seat[i].folded = false;
        this.seat[i].allIn = false;
        this.seat[i].streetBet = 0;
        this.seat[i].totalBet = 0;
      }
      this.community = [];
      this.street = 0;
      this.over = false;
      this.result = null;
      this.deck = shuffle(newDeck(), this.rng);
      this.deckPtr = 0;
      for (let i = 0; i < this.seats; i++) this.seat[i].hand = [this.deck[this.deckPtr++], this.deck[this.deckPtr++]];
      // 盲注
      this.postBlind((this.button + 1) % this.seats, this.sb);
      this.postBlind((this.button + 2) % this.seats, this.bb);
      // 破产玩家（筹码 0）标记为全下旁观，避免无法行动导致的下注死循环
      for (let i = 0; i < this.seats; i++) {
        if (this.seat[i].stack === 0) this.seat[i].allIn = true;
      }
      this.currentBet = this.bb;
      this.acted = new Set();
      this.toAct = this.nextActive((this.button + 3) % this.seats); // UTG
      // 全员全下(无一人可行动) → 直接补牌摊牌
      if (this.toAct === -1) { this.runOut(); this.settleShowdown(); }
    }

    postBlind(seatIdx, amt) {
      const s = this.seat[seatIdx];
      const a = Math.min(s.stack, amt);
      s.stack -= a;
      s.streetBet += a;
      s.totalBet += a;
      if (s.stack === 0) s.allIn = true;
    }

    nextActive(from) {
      let n = from;
      for (let g = 0; g < this.seats; g++) {
        n = n % this.seats;
        if (!this.seat[n].folded && !this.seat[n].allIn) return n;
        n++;
      }
      return -1;
    }

    betAmount() {
      if (this.street === 0) return 5; // 开池 2.5bb
      return Math.max(2, Math.round(this.pot() * 2 / 3)); // 2/3 底池
    }
    raiseTo() {
      if (this.street === 0 && this.currentBet === this.bb) return 5; // 开池
      return this.currentBet * 3;
    }

    legalActions(seatIdx) {
      const s = this.seat[seatIdx];
      const toCall = this.currentBet - s.streetBet;
      const acts = [];
      if (toCall <= 0) {
        acts.push('check');
        if (s.stack > 0) acts.push('bet');
      } else {
        acts.push('fold');
        if (s.stack <= toCall) acts.push('allin');
        else { acts.push('call'); if (s.stack > 0) acts.push('raise'); }
      }
      if (s.stack > 0 && !acts.includes('allin')) acts.push('allin');
      return acts;
    }

    applyAction(seatIdx, action) {
      if (this.over) throw new Error('对局已结束');
      if (seatIdx !== this.toAct) throw new Error('未轮到该玩家');
      const s = this.seat[seatIdx];
      const toCall = this.currentBet - s.streetBet;

      if (action === 'fold') {
        s.folded = true;
      } else {
        let target = null;
        if (action === 'check') target = s.streetBet;
        else if (action === 'call') target = this.currentBet;
        else if (action === 'bet') target = this.betAmount();
        else if (action === 'raise') target = this.raiseTo();
        else if (action === 'allin') target = s.streetBet + s.stack;
        else throw new Error('未知动作 ' + action);

        if (action === 'bet' || action === 'raise') {
          // 下注/加注必须抬到高于 currentBet
          if (target <= this.currentBet) target = this.currentBet + (action === 'bet' ? this.betAmount() : this.bb);
        }
        const add = Math.min(target - s.streetBet, s.stack);
        if (add > 0) {
          s.stack -= add;
          s.streetBet += add;
          s.totalBet += add;
          if (s.stack === 0) s.allIn = true;
          if (s.streetBet > this.currentBet) this.currentBet = s.streetBet;
        }
      }

      this.acted.add(seatIdx);
      this.history.push({ street: this.street, seat: seatIdx, action, amount: s.streetBet });

      // 只剩一人未弃牌 → 弃牌赢
      if (this.notFolded().length === 1) return this.settleByFold();
      // 全员全下(≥2 未弃牌) → 补牌摊牌
      if (this.activePlayers().length === 0) {
        if (this.notFolded().length >= 2) { this.runOut(); return this.settleShowdown(); }
      }

      this.advance();
      return null;
    }

    advance() {
      this.toAct = this.nextActive(this.toAct + 1);
      if (this.toAct === -1) return;
      if (this.streetClosed()) this.advanceStreet();
    }

    streetClosed() {
      const active = this.activePlayers();
      if (active.length === 0) return true;
      for (const i of active) {
        if (this.seat[i].streetBet !== this.currentBet) return false;
        if (!this.acted.has(i)) return false;
      }
      return true;
    }

    advanceStreet() {
      for (let i = 0; i < this.seats; i++) this.seat[i].streetBet = 0;
      this.currentBet = 0;
      this.acted = new Set();
      if (this.street === 3) { this.settleShowdown(); return; }
      this.street++;
      // 发公共牌
      if (this.street === 1) for (let i = 0; i < 3; i++) this.community.push(this.deck[this.deckPtr++]);
      else this.community.push(this.deck[this.deckPtr++]);
      // 翻后 SB 先
      this.toAct = this.nextActive((this.button + 1) % this.seats);
    }

    runOut() { while (this.community.length < 5) this.community.push(this.deck[this.deckPtr++]); }

    // 牌力最强的一批座位（平局并列）
    bestAmong(list) {
      let best = null, winners = [];
      for (const i of list) {
        const s = eval7([...this.seat[i].hand, ...this.community]);
        if (!best || cmp(s, best) > 0) { best = s; winners = [i]; }
        else if (cmp(s, best) === 0) winners.push(i);
      }
      return { winners, score: best };
    }

    settleByFold() {
      const winner = this.notFolded()[0];
      const pot = this.pot();
      this.seat[winner].stack += pot;
      this.runOut(); // 补发公共牌到 5 张（教学展示：若没人弃牌会摊出什么牌面）
      this.over = true;
      this.result = { type: 'fold', winners: [{ seat: winner, amount: pot }], pot, board: this.community.slice() };
      return this.result;
    }

    settleShowdown() {
      const contenders = this.notFolded();
      // levels 覆盖所有玩家(含已弃牌)的投入——弃牌玩家的盲注/死钱也在池中
      const levels = [...new Set(this.seat.map((s) => s.totalBet).filter((t) => t > 0))].sort((a, b) => a - b);
      const payouts = {};
      const pots = [];
      let prev = 0;
      for (const L of levels) {
        let layerPot = 0;
        for (let i = 0; i < this.seats; i++) {
          layerPot += Math.max(0, Math.min(this.seat[i].totalBet, L) - prev);
        }
        let eligible = contenders.filter((i) => this.seat[i].totalBet >= L);
        // 极端场景：本层全是死钱(如弃牌盲注、破产玩家投入0)，无人投入>=L → 归未弃牌中牌力最强者
        if (eligible.length === 0) eligible = contenders;
        if (eligible.length > 0 && layerPot > 0) {
          const { winners, score } = this.bestAmong(eligible);
          const share = Math.floor(layerPot / winners.length);
          let leftover = layerPot - share * winners.length;
          for (const i of winners) { payouts[i] = (payouts[i] || 0) + share; }
          for (const i of winners) { if (leftover > 0) { payouts[i] += 1; leftover--; } }
          pots.push({ level: L, layerPot, winners, handName: handName(score) });
        }
        prev = L;
      }
      for (const i in payouts) this.seat[i].stack += payouts[i];
      this.over = true;
      this.result = { type: 'showdown', payouts, pots, pot: this.pot() };
      return this.result;
    }
  }

  return {
    RANKS, SUITS, rankOf, suitOf, cardStr, round1,
    newDeck, shuffle, holeLabel,
    eval5, eval7, evalBest, cmp, handName, HAND_NAMES,
    Game,
  };
});
