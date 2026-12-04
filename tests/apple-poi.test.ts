import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { placeKinds } from '../site/app/place-kinds.ts'
import { catalogFile, loadApplePoi, loadCatalog } from '../src/data/load.ts'

// Every MKPointOfInterestCategory raw value in the iOS 26 SDK, printed by
// MapKit itself from the constants in Xcode's iPhoneOS SDK header
// MapKit.framework/Headers/MKPointOfInterestCategory.h (those available
// before iOS 27, the app's oldest supported iOS being 26).
const MAPKIT_CATEGORIES = new Set([
  'MKPOICategoryAnimalService',
  'MKPOICategoryAirport',
  'MKPOICategoryAmusementPark',
  'MKPOICategoryAquarium',
  'MKPOICategoryATM',
  'MKPOICategoryAutomotiveRepair',
  'MKPOICategoryBakery',
  'MKPOICategoryBank',
  'MKPOICategoryBaseball',
  'MKPOICategoryBasketball',
  'MKPOICategoryBeach',
  'MKPOICategoryBeauty',
  'MKPOICategoryBowling',
  'MKPOICategoryBrewery',
  'MKPOICategoryCafe',
  'MKPOICategoryCampground',
  'MKPOICategoryCarRental',
  'MKPOICategoryCastle',
  'MKPOICategoryConventionCenter',
  'MKPOICategoryDistillery',
  'MKPOICategoryEVCharger',
  'MKPOICategoryFairground',
  'MKPOICategoryFireStation',
  'MKPOICategoryFishing',
  'MKPOICategoryFitnessCenter',
  'MKPOICategoryFoodMarket',
  'MKPOICategoryFortress',
  'MKPOICategoryGasStation',
  'MKPOICategoryGolf',
  'MKPOICategoryGoKart',
  'MKPOICategoryHiking',
  'MKPOICategoryHospital',
  'MKPOICategoryHotel',
  'MKPOICategoryKayaking',
  'MKPOICategoryLandmark',
  'MKPOICategoryLaundry',
  'MKPOICategoryLibrary',
  'MKPOICategoryMailbox',
  'MKPOICategoryMarina',
  'MKPOICategoryMiniGolf',
  'MKPOICategoryMovieTheater',
  'MKPOICategoryMuseum',
  'MKPOICategoryMusicVenue',
  'MKPOICategoryNationalMonument',
  'MKPOICategoryNationalPark',
  'MKPOICategoryNightlife',
  'MKPOICategoryPark',
  'MKPOICategoryParking',
  'MKPOICategoryPharmacy',
  'MKPOICategoryPlanetarium',
  'MKPOICategoryPolice',
  'MKPOICategoryPostOffice',
  'MKPOICategoryPublicTransport',
  'MKPOICategoryRestaurant',
  'MKPOICategoryRestroom',
  'MKPOICategoryRockClimbing',
  'MKPOICategoryRVPark',
  'MKPOICategorySchool',
  'MKPOICategorySkatePark',
  'MKPOICategorySkating',
  'MKPOICategorySkiing',
  'MKPOICategorySoccer',
  'MKPOICategorySpa',
  'MKPOICategoryStadium',
  'MKPOICategoryStore',
  'MKPOICategorySurfing',
  'MKPOICategorySwimming',
  'MKPOICategoryTennis',
  'MKPOICategoryTheater',
  'MKPOICategoryUniversity',
  'MKPOICategoryWinery',
  'MKPOICategoryVolleyball',
  'MKPOICategoryZoo',
])

describe("Card for here's Apple Maps kinds of place", () => {
  test('every kind is one MapKit has', async () => {
    const kinds = Object.keys(await loadApplePoi())
    expect(kinds.length).toBeGreaterThan(0)
    for (const kind of kinds) expect(MAPKIT_CATEGORIES).toContain(kind)
  })

  test('every target is a category the answer can pick as a kind of place', async () => {
    const catalog = await loadCatalog()
    const ids = new Set(catalog.categories.map((c) => c.id))
    const kinds = placeKinds(catalog)
    const keys = new Set([...kinds.quick, ...kinds.more].map((k) => k.key))
    for (const id of Object.values(await loadApplePoi(undefined, catalog))) {
      expect(ids).toContain(id)
      expect(keys).toContain(id)
    }
  })

  test('a kind naming no category is refused', async () => {
    const catalog = await loadCatalog()
    const dir = await mkdtemp(path.join(tmpdir(), 'apple-poi-'))
    await writeFile(
      path.join(dir, 'apple-poi.yaml'),
      'MKPOICategoryBakery: bakeries\n',
    )
    await expect(loadApplePoi(dir, catalog)).rejects.toThrow(
      'MKPOICategoryBakery names no category bakeries',
    )
  })

  test('the card data the app downloads, the site and the hosted server read never has them', async () => {
    const downloaded = JSON.stringify(await catalogFile())
    const bundled = JSON.stringify(await loadCatalog())
    for (const text of [downloaded, bundled])
      expect(text).not.toContain('MKPOICategory')
  })
})
