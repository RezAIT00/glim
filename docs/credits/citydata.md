# Credits: city data

All from the City of New York's open data, which the city offers for use without restriction (NYC Open Data terms of use, https://opendata.cityofnewyork.us/overview/#termsofuse; Open Data Law, Administrative Code section 23-502: no registration, licence or usage limits). The city gives no warranty and does not endorse this game. Downloaded 23 December 2026.

| Data | Publisher | Source |
|---|---|---|
| Building Footprints (BUILDING) | Office of Technology and Innovation | https://data.cityofnewyork.us/d/5zhs-2jue |
| PLUTO, tax lot attributes | Department of City Planning | https://data.cityofnewyork.us/d/64uk-42ks |
| MapPLUTO, tax lot outlines | Department of City Planning | NYC DCP public ArcGIS feature service MAPPLUTO |
| Individual Landmark and Historic District Building Database | Landmarks Preservation Commission | https://data.cityofnewyork.us/d/gpmc-yuvp |
| Planimetric database: roadbed, transportation structures, hydrography structures, open space (parks), elevation points; also sidewalk, curb, pavement edge, shoreline, retaining wall for comparison | OTI | https://data.cityofnewyork.us/d/i36f-5ih7, /r9cu-9r7b, /6hbv-tek4, /y6ja-fw4f, /9uxf-ng6q |
| Street Centerline | OTI | https://data.cityofnewyork.us/d/inkn-q76z |
| 2015 Street Tree Census | NYC Parks | https://data.cityofnewyork.us/d/uvpi-gqnh |
| Hydrants | Department of Environmental Protection | https://data.cityofnewyork.us/d/5bgh-vtsn |
| Borough Boundaries | Department of City Planning | https://data.cityofnewyork.us/d/gthc-hcne |
| NYC 3-D Building Model (multipatch, 2014) | OTI (formerly DoITT) | http://maps.nyc.gov/download/3dmodel/DA_WISE_Multipatch.zip |

Positions and heights of a few landmarks (One World Trade Center spire, Statue of Liberty, bridge towers' heights) are general public knowledge.
Software: shapely, pyproj, pyogrio/GDAL, numpy, mapbox-earcut, matplotlib (all open source, used only to build the files).
