import { test as base, expect } from '@playwright/test'

/**
 * E2E 共通の test。レイヤパネルの既定（EOxCloudless 2025 だけ ON。OpenFreeMap・PLATEAU・建物は OFF）は、
 * 衛星画像が背景になり、画素の数え上げ（青・赤）や、OpenFreeMap・建物を前提にした確認を乱す。
 * そこで、開発サーバーだけが受ける window.__KMLEARTHPRO_LAYER_DEFAULTS__ で、従来の既定（OpenFreeMap・建物 ON、EOx OFF）にそろえる。
 * 新しい既定そのものの確認は、e2e/layers.e2e.ts の「既定」のテスト（上書きなし）で行う
 */
export const LEGACY_LAYERS = { eox: false, imagery: false, basemap: true, terrain: true, plateau: true, globalBuildings: true }

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript((v) => {
      ;(window as unknown as { __KMLEARTHPRO_LAYER_DEFAULTS__: unknown }).__KMLEARTHPRO_LAYER_DEFAULTS__ = v
    }, LEGACY_LAYERS)
    await use(page)
  },
})
export { expect }
