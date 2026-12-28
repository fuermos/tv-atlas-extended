# Map data

`countries.json` (higher-detail 1:50m) and `countries-world.json` (overview
1:110m) are derived from Natural Earth's Admin 0 Countries data. The renderer
cross-fades between the overview and detailed layers when zooming the globe
(absorbed from upstream TV Atlas commit c559a6e). Natural Earth data is in the
public domain.

Source: https://www.naturalearthdata.com/

# Country search names

`country-search.json` maps lowercase names and codes to Radio Browser country
codes. It combines Radio Browser's country directory, retrieved on 2026-09-29,
with the labels in `countries.json` and the aliases `USA`, `United States`, `UK`,
and `Great Britain`. Entries without a name or a two-letter code are excluded.
The UI and fetch script share this bundled snapshot, so lookup works offline
without another network request. Update it when country names or codes change.

Source: https://de1.api.radio-browser.info/json/countries

# Channel data

TV Atlas reads channels from the public Famelack dataset
(https://data.famelack.com/tv/, mirrored at
https://github.com/famelack/famelack-data), released under the MIT License.
The license does not cover the third-party streams the dataset points to.
