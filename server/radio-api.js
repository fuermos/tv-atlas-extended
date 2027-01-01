'use strict'

// Radio Browser API query contract (1.14.0).
// Keeps the boolean query flags as literal lowercase strings and always uses
// /json/stations/search for tag lookups rather than /json/tags (which can be
// capped server-side at 1000 entries). Centralising the paths makes the
// contract easy to unit-test without network access.

const WORLD_PATH = '/json/stations/search?has_geo_info=true&hidebroken=true&order=clickcount&reverse=true&limit=500'
const RANDOM_PATH = '/json/stations/search?has_geo_info=true&hidebroken=true&order=random&limit=160'

function countryStationsPath(code) {
  const upper = String(code || '').toUpperCase()
  if (!/^[A-Z]{2}$/.test(upper)) throw new Error('Country code must contain two letters')
  return `/json/stations/search?countrycode=${encodeURIComponent(upper)}&hidebroken=true&order=clickcount&reverse=true&limit=500`
}

function searchPaths(query) {
  const trimmed = String(query || '').trim()
  if (trimmed === '') throw new Error('Search text is empty')
  if (trimmed.length > 128) throw new Error('Search text is too long')
  const encoded = encodeURIComponent(trimmed)
  return {
    name: `/json/stations/search?name=${encoded}&hidebroken=true&order=clickcount&reverse=true&limit=120`,
    tag: `/json/stations/search?tag=${encoded}&hidebroken=true&order=clickcount&reverse=true&limit=80`
  }
}

module.exports = { WORLD_PATH, RANDOM_PATH, countryStationsPath, searchPaths }
