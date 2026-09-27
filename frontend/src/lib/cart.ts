'use client';

import { useCallback, useEffect, useState } from 'react';

/** Cart lives in the browser only; prices and stock are re-validated by the API at checkout. */
export interface CartLine { productId: string; slug: string; name: string; priceInr: number; quantity: number }

const KEY = 'rl.cart';
const read = (): CartLine[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};

export function useCart() {
  const [lines, setLines] = useState<CartLine[]>([]);
  useEffect(() => setLines(read()), []);
  const persist = useCallback((next: CartLine[]) => {
    setLines(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }, []);
  return {
    lines,
    count: lines.reduce((s, l) => s + l.quantity, 0),
    totalInr: lines.reduce((s, l) => s + l.priceInr * l.quantity, 0),
    add: (l: Omit<CartLine, 'quantity'>, qty = 1) => {
      const cur = read();
      const existing = cur.find((x) => x.productId === l.productId);
      persist(existing ? cur.map((x) => (x.productId === l.productId ? { ...x, quantity: x.quantity + qty } : x)) : [...cur, { ...l, quantity: qty }]);
    },
    setQuantity: (productId: string, quantity: number) =>
      persist(read().map((x) => (x.productId === productId ? { ...x, quantity } : x)).filter((x) => x.quantity > 0)),
    clear: () => persist([]),
  };
}
