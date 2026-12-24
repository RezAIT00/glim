# Credits: render

| Asset | Used in | URL | Licence |
|---|---|---|---|
| Kloofendal 48d Partly Cloudy (Pure Sky), Poly Haven | `public/render/sky.webp` (visible sky, reflections), `public/render/sky_light.hdr` (Blender bake), `src/render/sky.json` (sky light numbers) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | CC0 1.0 (https://polyhaven.com/license) |

The sun was painted out of the photograph; the game draws its own. Everything else in `src/render` is our own code. Published methods it follows: ground-truth ambient occlusion (Jimenez 2016), AgX film curve (Troy Sobotka; the polynomial fit and matrices as used in three.js, MIT), spherical-harmonic irradiance reconstruction (Geomerics), interleaved gradient noise (Jimenez 2014), box-corrected reflections (Lagarde 2012), FXAA (Lottes).
