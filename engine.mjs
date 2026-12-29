// What track.mjs uses of the engine. build.mjs bundles this file into dist/engine.mjs.
export {
  CARRIER_CATALOG, carrierInfo, carrierRequirements, checksumRejections, detectCarrierMatch, failureKind, isPartialAnswer,
  normalizeTrackingNumber, parseTrackingInput, resolveShopTrackingLink, resultStage, shopTrackingLinks, universalPlan,
  validTrackingNumber,
} from 'universal-parcel-scraper';
export { createTracker } from 'universal-parcel-scraper/node';
export { parcelTrackingLinks } from 'universal-parcel-scraper/app';
