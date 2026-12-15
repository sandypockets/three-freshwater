# Third-party notices

The [MIT licence](LICENSE) covers Freshwater’s original code and documentation. The following terms apply to the included data, artwork and dependencies. Keep the relevant notices with any redistributed copies. Asset paths below are relative to `assets/freshwater/` in the build and `public/assets/freshwater/` in the source tree.

## Waterways and structures

**OpenStreetMap.** The water outlines include data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The [water masks](data/water-masks.json) and the spatial databases derived from them are available under the [Open Database Licence 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The masks encode projected shorelines as runs of water cells. The three `dive-*.bin.gz` grids add synthetic depths to those outlines. The MIT licence covers the generator separately.

Credit OpenStreetMap when displaying the data. If you distribute a modified database, follow the ODbL attribution, access and share-alike provisions. See the [OpenStreetMap attribution guidelines](https://osmfoundation.org/wiki/Attribution_Guidelines).

**Ottawa and Ontario.** The canal, ice, quay, bridge and lock geometry represents real places. Lock positions and heights use measurements from [City of Ottawa 2021 imagery](https://maps.ottawa.ca/arcgis/rest/services/Basemap_Imagery_2021/MapServer) and the [Ontario elevation model](https://ws.geoservices.lrc.gov.on.ca/arcgis5/rest/services/Elevation/Ontario_DTM_LidarDerived/ImageServer). [Parks Canada](https://parks.canada.ca/lhn-nhs/on/rideau/visit/navigation/donnees-navigation-data) supplied reference dimensions. The models simplify these features for rendering.

- Contains information licensed under the [Open Government Licence – City of Ottawa](https://ottawa.ca/en/city-hall/open-transparent-and-accountable-government/open-data/open-data-licence-version-20).
- Contains information licensed under the [Open Government Licence – Ontario](https://www.ontario.ca/page/open-government-licence-ontario).

The sample depths are fictional. Never use these assets for navigation, diving decisions or engineering.

## Fish

The images in `underwater/` have been cropped, aligned, masked, resized and mapped onto animated models.

| File | Source and terms |
| --- | --- |
| `pike.webp` | [Northern pike](https://commons.wikimedia.org/wiki/File:Northern_pike_%2832366485647%29_%28cropped%29.jpg), Sam Stukel, USFWS Mountain-Prairie. The image was also mirrored. [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). Retain the credit, source, licence link and description of changes. |
| `perch.webp` | [Yellow perch](https://commons.wikimedia.org/wiki/File:Yellow_Perch_%28Perca_flavescens%29_white_background.jpg), Sam Stukel, U.S. Fish and Wildlife Service. Public domain in the United States. |
| `shiner.webp` | [Golden shiner](https://www.fws.gov/media/golden-shiner), Duane Raver, U.S. Fish and Wildlife Service. Public domain in the United States. |

## Materials and models

The following source assets use [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

- **Surface textures.** The five sets under `textures/` use [Poly Haven](https://polyhaven.com/license) scans. The texture manifest lists each asset, its source page and its physical scale.
- **Riverbed.** The three meshes in `underwater/` are simplified, repacked versions of Poly Haven’s [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02), [Rock 09](https://polyhaven.com/a/rock_09) and [Rock Face 02](https://polyhaven.com/a/rock_face_02).
- **Crew.** The seated figure in `golfer.glb.gz` uses the realistic male from Blender Studio’s [Human Base Meshes](https://www.blender.org/download/demo-files/), with clothing and a rig adapted for the boat seats.
- **Hands.** `boats/runabout-hands.glb.gz` uses the [MakeHuman base mesh and rig](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data), [system skin](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), Mindfront’s hand adjustments and jujube’s knuckles from [Hands 01](https://www.makehumancommunity.org/assets/assetpacks/hands01.html), and Mindfront’s Aksel normal map from [Skins 02](https://static.makehumancommunity.org/assets/assetpacks/skins02.html).

## Project artwork

Freshwater grants the same MIT permissions for its own contributions to the boat models, textures, wave spectrum and example images, to the extent those rights are held by the project. The separate terms above still apply to material incorporated into them. The foam texture `boats/aerated-water.jpg` was generated with OpenAI image generation. The boat registration numbers are fictional.

## Runtime libraries

The build imports [Three.js](https://github.com/mrdoob/three.js) and [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) as external modules. The model loader uses [meshoptimizer](https://github.com/zeux/meshoptimizer) through the Three.js add-ons. All three use the MIT licence.

- Three.js — Copyright © 2010–2026 three.js authors
- three-mesh-bvh — Copyright (c) 2018 Garrett Johnson
- meshoptimizer — Copyright (c) 2016–2026 Arseny Kapoulkine

The following terms apply to each of these libraries.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
