import { describe, expect, test } from 'vitest'
import { placeKinds } from '../site/app/place-kinds.ts'
import { loadCatalog } from '../src/data/load.ts'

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

describe("categories' Apple Maps kinds of place", () => {
  test('every one is a kind MapKit has', async () => {
    const catalog = await loadCatalog()
    const used = catalog.categories.flatMap((c) => c.apple_poi ?? [])
    expect(used.length).toBeGreaterThan(0)
    for (const kind of used) expect(MAPKIT_CATEGORIES).toContain(kind)
  })

  test('each mapped category is a kind of place the answer can pick', async () => {
    const catalog = await loadCatalog()
    const kinds = placeKinds(catalog)
    const keys = new Set([...kinds.quick, ...kinds.more].map((k) => k.key))
    for (const c of catalog.categories)
      if (c.apple_poi !== undefined) expect(keys).toContain(c.id)
  })
})
