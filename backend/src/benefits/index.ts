/**
 * Customer Benefits module — front door.
 *
 * The rest of RootsLocker imports from here only (never from the module's other files or its repository). Checkout
 * previews and places orders through it; payments tell it when an order is paid or cancelled. See
 * docs/benefits.md for the design.
 */
export { previewOffer, placeOrderWithOffer, withOffer, commitOffer, releaseOffer, returnOffer } from './offers';
export type { OfferCheckout, OfferDraft } from './offers';
export { listOffers, getOffer, createOffer, updateOffer, generatePersonalCodes, listPersonalCodes } from './admin';
