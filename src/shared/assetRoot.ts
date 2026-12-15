declare const __FRESHWATER_ASSET_ROOT__: string | undefined;

export const assetRoot = typeof __FRESHWATER_ASSET_ROOT__ === 'string'
  ? __FRESHWATER_ASSET_ROOT__
  : '/assets/freshwater';
