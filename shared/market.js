// Real order book with price-time priority, partial fills, self-trade prevention

export const SIDE = { BID: 'bid', ASK: 'ask' };

export class OrderBook {
  constructor(base, quote) {
    this.base = base;
    this.quote = quote;
    this.bids = []; // sorted desc by price
    this.asks = []; // sorted asc by price
    this.orderIndex = new Map(); // orderId -> order ref
    this.fills = [];  // fills this tick (reset each tick)
    this.lastPrice = null;
    this.priceHistory = []; // up to 144 entries (24h at 10min intervals)
    this._nextId = 1;
  }

  nextOrderId() {
    return `${this.base}_${this.quote}_${this._nextId++}`;
  }

  addOrder({ playerId, side, price, qty, faction }) {
    if (qty <= 0 || price <= 0) return { ok: false, error: 'invalid' };
    const order = {
      id: this.nextOrderId(),
      playerId,
      faction,
      side,
      price,
      qty,
      remainingQty: qty,
      createdAt: Date.now(),
    };
    const fills = this._match(order);
    if (order.remainingQty > 0) {
      this._insertOrder(order);
    }
    return { ok: true, orderId: order.id, fills };
  }

  cancelOrder(orderId, playerId) {
    const order = this.orderIndex.get(orderId);
    if (!order) return { ok: false, error: 'not_found' };
    if (order.playerId !== playerId) return { ok: false, error: 'not_owner' };
    this._removeOrder(order);
    return { ok: true, refundQty: order.remainingQty, refundSide: order.side, price: order.price };
  }

  _match(incoming) {
    const fills = [];
    const opposites = incoming.side === SIDE.BID ? this.asks : this.bids;

    while (incoming.remainingQty > 0 && opposites.length > 0) {
      const best = opposites[0];
      // Self-trade prevention
      if (best.playerId === incoming.playerId) break;
      // Price crossing check
      const crosses = incoming.side === SIDE.BID
        ? incoming.price >= best.price
        : incoming.price <= best.price;
      if (!crosses) break;

      const fillQty = Math.min(incoming.remainingQty, best.remainingQty);
      const fillPrice = best.price; // maker price

      fills.push({
        takerOrderId: incoming.id,
        makerOrderId: best.id,
        takerPlayerId: incoming.playerId,
        makerPlayerId: best.playerId,
        price: fillPrice,
        qty: fillQty,
        side: incoming.side,
        base: this.base,
        quote: this.quote,
        partial: fillQty < incoming.qty || fillQty < best.qty,
      });

      this.fills.push(fills[fills.length - 1]);
      this.lastPrice = fillPrice;

      incoming.remainingQty -= fillQty;
      best.remainingQty -= fillQty;

      if (best.remainingQty === 0) {
        this.orderIndex.delete(best.id);
        opposites.shift();
      }
    }
    return fills;
  }

  _insertOrder(order) {
    const arr = order.side === SIDE.BID ? this.bids : this.asks;
    this.orderIndex.set(order.id, order);
    if (order.side === SIDE.BID) {
      let i = 0;
      while (i < arr.length && (arr[i].price > order.price || (arr[i].price === order.price && arr[i].createdAt < order.createdAt))) i++;
      arr.splice(i, 0, order);
    } else {
      let i = 0;
      while (i < arr.length && (arr[i].price < order.price || (arr[i].price === order.price && arr[i].createdAt < order.createdAt))) i++;
      arr.splice(i, 0, order);
    }
  }

  _removeOrder(order) {
    this.orderIndex.delete(order.id);
    const arr = order.side === SIDE.BID ? this.bids : this.asks;
    const idx = arr.indexOf(order);
    if (idx !== -1) arr.splice(idx, 1);
  }

  getDepth(levels = 10) {
    const bidDepth = [];
    const askDepth = [];
    let bidTotal = 0, askTotal = 0;
    for (let i = 0; i < Math.min(levels, this.bids.length); i++) {
      bidTotal += this.bids[i].remainingQty;
      bidDepth.push({ price: this.bids[i].price, qty: this.bids[i].remainingQty, total: bidTotal });
    }
    for (let i = 0; i < Math.min(levels, this.asks.length); i++) {
      askTotal += this.asks[i].remainingQty;
      askDepth.push({ price: this.asks[i].price, qty: this.asks[i].remainingQty, total: askTotal });
    }
    return { bids: bidDepth, asks: askDepth, lastPrice: this.lastPrice, spread: this._spread() };
  }

  _spread() {
    if (this.bids.length && this.asks.length) {
      return this.asks[0].price - this.bids[0].price;
    }
    return null;
  }

  recordPriceHistory() {
    if (this.lastPrice !== null) {
      this.priceHistory.push({ t: Date.now(), p: this.lastPrice });
      if (this.priceHistory.length > 144) this.priceHistory.shift();
    }
  }

  flushFills() {
    const f = this.fills;
    this.fills = [];
    return f;
  }

  serialize() {
    return {
      base: this.base,
      quote: this.quote,
      bids: this.bids,
      asks: this.asks,
      lastPrice: this.lastPrice,
      priceHistory: this.priceHistory,
      _nextId: this._nextId,
    };
  }

  static deserialize(data) {
    const ob = new OrderBook(data.base, data.quote);
    ob.bids = data.bids || [];
    ob.asks = data.asks || [];
    ob.lastPrice = data.lastPrice;
    ob.priceHistory = data.priceHistory || [];
    ob._nextId = data._nextId || 1;
    // Rebuild index
    for (const o of [...ob.bids, ...ob.asks]) {
      ob.orderIndex.set(o.id, o);
    }
    return ob;
  }
}

export function createMarket() {
  return {
    crystal_flux: new OrderBook('crystal', 'flux'),
    ore_flux:     new OrderBook('ore', 'flux'),
    biomass_flux: new OrderBook('biomass', 'flux'),
  };
}

export function pairKey(base, quote) {
  return `${base}_${quote}`;
}
