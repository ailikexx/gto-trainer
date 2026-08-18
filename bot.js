/**
 * 机器人 AI（翻前按 GTO 范围 + 翻后启发式）
 *
 * 依赖：engine.js（E）、data.js（G）
 * 浏览器：window.Bot；Node：require('./bot.js')
 *
 * 说明：翻前在「有范围数据的场景」严格按范围；缺口场景（冷跟/挤压/SB 面对加注）用启发式。
 *       翻后为牌力启发式（非 GTO）。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    const E = require('./engine.js');
    const G = require('./data.js');
    module.exports = factory(E, G);
  } else {
    root.Bot = factory(root.Engine, root.GTO);
  }
})(typeof self !== 'undefined' ? self : this, function (E, G) {
  'use strict';

  const holeLabel = E.holeLabel;

  // 返回的动作若非法，则降级为安全合法动作
  function ensureLegal(action, legal) {
    if (legal.includes(action)) return action;
    if ((action === 'raise' || action === 'bet') && legal.includes('allin')) return 'allin';
    if (action === 'call' && legal.includes('allin')) return 'allin';
    if (legal.includes('fold')) return 'fold';
    return legal[legal.length - 1];
  }

  // 牌力评估：成牌等级(0-8) + 听牌数
  function handStrength(game, seatIdx) {
    const s = game.seat[seatIdx];
    const board = game.community;
    let tier = 0, draws = 0;
    if (board.length >= 3) {
      const score = E.evalBest([...s.hand, ...board]);
      tier = score[0];
      // 同花听：正好 4 张同花（>=5 已算成牌 tier）
      const suitCount = {};
      for (const c of [...s.hand, ...board]) {
        const su = Math.floor(c / 13);
        suitCount[su] = (suitCount[su] || 0) + 1;
      }
      if (Object.values(suitCount).some((x) => x === 4)) draws += 1;
    } else {
      // 翻前：只用起手牌
      tier = (s.hand[0] % 13 === s.hand[1] % 13) ? 1 : 0.5;
    }
    return { tier, draws };
  }

  // 统计本街加注次数 + 最后加注者位置
  function streetInfo(game) {
    let raises = 0, lastRaiserPos = null;
    for (const h of game.history) {
      if (h.street !== game.street) continue;
      if (h.action === 'raise' || h.action === 'bet') { raises++; lastRaiserPos = game.positionOf(h.seat); }
    }
    return { raises, lastRaiserPos };
  }

  // ---------- 翻前决策 ----------
  function preflopDecision(game, seatIdx, rng) {
    const s = game.seat[seatIdx];
    const pos = game.positionOf(seatIdx);
    const label = holeLabel(s.hand[0], s.hand[1]);
    const toCall = game.currentBet - s.streetBet;
    const legal = game.legalActions(seatIdx);
    const { raises, lastRaiserPos } = streetInfo(game);

    // 1. 可免费看（无人加注且已补齐）→ 只可能是 BB
    if (toCall <= 0) {
      if (raises === 0 && pos === 'BB') {
        if (rng() < 0.06) return ensureLegal('raise', legal); // 偶尔用强牌加注
        return 'check';
      }
      return legal.includes('check') ? 'check' : 'call';
    }

    // 2. 只有盲注（无人加注）→ SB 补盲 或 位置 RFI
    if (raises === 0) {
      if (pos === 'SB') {
        const r = G.parsedSpots.rfi.BTN.raise;
        if (r && r.has(label)) return 'raise';
        if (rng() < 0.25) return 'call'; // 补盲看翻牌
        return 'fold';
      }
      // UTG/HJ/CO/BTN 开池（RFI）
      const set = G.parsedSpots.rfi[pos] && G.parsedSpots.rfi[pos].raise;
      if (set) return set.has(label) ? 'raise' : 'fold';
      return rng() < 0.2 ? 'raise' : 'fold';
    }

    // 3. 面对一次加注 → 3bet/call/fold
    if (raises === 1) {
      if (pos === 'BB') {
        const sc = lastRaiserPos === 'SB' ? G.parsedSpots.blind_def.BB_vs_SB : G.parsedSpots.blind_def.BB_vs_BTN;
        if (sc) {
          if (sc['3bet'] && sc['3bet'].has(label)) return ensureLegal('raise', legal);
          if (sc.call && sc.call.has(label)) return 'call';
          return 'fold';
        }
      }
      if (pos === 'CO' || pos === 'BTN') {
        const early = (lastRaiserPos === 'UTG' || lastRaiserPos === 'HJ');
        const sc = early ? G.parsedSpots.vs_open.vs_EP : G.parsedSpots.vs_open.vs_CO;
        if (sc) {
          if (sc['3bet'] && sc['3bet'].has(label)) return ensureLegal('raise', legal);
          if (sc.call && sc.call.has(label)) return 'call';
          return 'fold';
        }
      }
      // 缺口启发式（HJ vs UTG、SB 面对加注等）：紧
      if (['AA', 'KK', 'QQ', 'AKs', 'AKo'].includes(label)) return ensureLegal('raise', legal);
      if (rng() < 0.15) return 'call';
      return 'fold';
    }

    // 4. 面对 3bet+ → 4bet/call/fold
    const oop = (pos === 'UTG' || pos === 'HJ');
    const sc = oop ? G.parsedSpots.vs_3bet.OOP : G.parsedSpots.vs_3bet.IP;
    if (sc) {
      if (sc['4bet'] && sc['4bet'].has(label)) return ensureLegal('raise', legal);
      if (sc.call && sc.call.has(label)) return 'call';
      return 'fold';
    }
    return 'fold';
  }

  // ---------- 翻后决策（启发式，非 GTO） ----------
  function postflopDecision(game, seatIdx, rng) {
    const s = game.seat[seatIdx];
    const legal = game.legalActions(seatIdx);
    const toCall = game.currentBet - s.streetBet;
    const { tier, draws } = handStrength(game, seatIdx);
    const opps = game.notFolded().length - 1;
    const multiway = opps >= 2;

    if (toCall <= 0) {
      // 可 check 或 bet
      if (tier >= 3) return ensureLegal('bet', legal);                 // 三条+
      if (tier >= 2 && !multiway) return ensureLegal('bet', legal);    // 两对(单挑)
      if (tier >= 2 && rng() < 0.6) return ensureLegal('bet', legal);  // 两对(多路)部分下注
      if (draws > 0 && rng() < 0.35) return ensureLegal('bet', legal); // 听牌半诈唬
      if (tier >= 1 && rng() < 0.2) return ensureLegal('bet', legal);  // 顶对偶尔下注
      return 'check';
    }
    // 面对下注
    if (tier >= 4) return ensureLegal('raise', legal);         // 顺子+ 加注
    if (tier >= 2) return 'call';                              // 两对/三条 跟注
    if (tier === 1 && rng() < 0.6) return 'call';              // 中对部分跟
    if (draws > 0 && rng() < 0.75) return 'call';              // 听牌跟
    if (rng() < 0.08) return ensureLegal('raise', legal);      // 偶尔诈唬
    return 'fold';
  }

  // 统一入口
  function decide(game, seatIdx, rng) {
    rng = rng || Math.random;
    const legal = game.legalActions(seatIdx);
    if (legal.length === 0) return null;
    const act = game.street === 0
      ? preflopDecision(game, seatIdx, rng)
      : postflopDecision(game, seatIdx, rng);
    return ensureLegal(act, legal);
  }

  // 确定性 GTO 正确动作（无诈唬/溜入随机），用于反馈判分；未知场景返回 null
  function preflopCorrect(game, seatIdx) {
    const s = game.seat[seatIdx];
    const pos = game.positionOf(seatIdx);
    const label = holeLabel(s.hand[0], s.hand[1]);
    const toCall = game.currentBet - s.streetBet;
    const { raises, lastRaiserPos } = streetInfo(game);

    if (toCall <= 0) return 'check'; // 免费看牌
    if (raises === 0) {
      if (pos === 'SB') return null; // SB 补盲/加注混合，无单一解
      const set = G.parsedSpots.rfi[pos] && G.parsedSpots.rfi[pos].raise;
      if (!set) return null;
      return set.has(label) ? 'raise' : 'fold';
    }
    if (raises === 1) {
      if (pos === 'BB') {
        const sc = lastRaiserPos === 'SB' ? G.parsedSpots.blind_def.BB_vs_SB : G.parsedSpots.blind_def.BB_vs_BTN;
        if (sc) {
          if (sc['3bet'] && sc['3bet'].has(label)) return 'raise';
          if (sc.call && sc.call.has(label)) return 'call';
          return 'fold';
        }
      }
      if (pos === 'CO' || pos === 'BTN') {
        const early = (lastRaiserPos === 'UTG' || lastRaiserPos === 'HJ');
        const sc = early ? G.parsedSpots.vs_open.vs_EP : G.parsedSpots.vs_open.vs_CO;
        if (sc) {
          if (sc['3bet'] && sc['3bet'].has(label)) return 'raise';
          if (sc.call && sc.call.has(label)) return 'call';
          return 'fold';
        }
      }
      return null; // 缺口场景
    }
    const oop = (pos === 'UTG' || pos === 'HJ');
    const sc = oop ? G.parsedSpots.vs_3bet.OOP : G.parsedSpots.vs_3bet.IP;
    if (sc) {
      if (sc['4bet'] && sc['4bet'].has(label)) return 'raise';
      if (sc.call && sc.call.has(label)) return 'call';
      return 'fold';
    }
    return null;
  }

  return { decide, preflopDecision, postflopDecision, preflopCorrect, handStrength, ensureLegal };
});
