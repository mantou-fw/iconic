import { useCallback, useRef, useState } from "react";
import { ReusableLibrary } from "./reusable-library";
import type { ReviewedProduct } from "./datasheet-review";

export function enqueueReview(items: ReviewedProduct[], product: ReviewedProduct) {
  const sameId = items.find(item => item.review.importId === product.review.importId);
  if (sameId) {
    if (JSON.stringify(sameId) !== JSON.stringify(product)) throw new Error("datasheetReview.reusedId");
    return items;
  }
  if (items.length >= 50) throw new Error("datasheetReview.full");
  return [...items, product];
}

export async function submitReview(product: ReviewedProduct, stage: (product: ReviewedProduct) => boolean) {
  const library = await ReusableLibrary.open();
  try {
    if (await library.isReviewed(product)) return { status: "already_reviewed", duplicate: true };
  } finally {
    library.close();
  }
  return { status: "awaiting_review", duplicate: !stage(product) };
}

/** Keep unapproved drafts scoped to this open project. They never enter project history. */
export function useDatasheetReviews() {
  const items = useRef<ReviewedProduct[]>([]);
  const [pending, setPending] = useState(items.current);
  const stage = useCallback((product: ReviewedProduct) => {
    const next = enqueueReview(items.current, product);
    if (next === items.current) return false;
    items.current = next;
    setPending(next);
    return true;
  }, []);
  const remove = useCallback((id: string) => {
    items.current = items.current.filter(item => item.review.importId !== id);
    setPending(items.current);
  }, []);
  return { pending, stage, remove };
}
