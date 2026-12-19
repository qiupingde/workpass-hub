# HR multilingual font assets

The web application uses self-hosted Noto Sans subsets for five scripts. Latin and Malay continue to use the existing Inter family; Chinese retains the existing Chinese fallback stack. `../script-fonts.css` declares only normal weights 400, 500 and 600 as WOFF2, retaining the Fontsource Unicode ranges. The existing bundler emits same-origin font assets; no font service is called at runtime.

| Script / language | Exact package                            |               Included font bytes |
| ----------------- | ---------------------------------------- | --------------------------------: |
| Bengali / bn      | `@fontsource/noto-sans-bengali@5.3.0`    |                           139,180 |
| Myanmar / my      | `@fontsource/noto-sans-myanmar@5.3.0`    |                           146,876 |
| Thai / th         | `@fontsource/noto-sans-thai@5.3.0`       |                            27,556 |
| Devanagari / hi   | `@fontsource/noto-sans-devanagari@5.3.0` |                           157,752 |
| Tamil / ta        | `@fontsource/noto-sans-tamil@5.3.0`      |                            45,536 |
| Total, 15 files   | All five scripts and three weights       | **516,900 bytes (about 505 KiB)** |

This is the total emitted font payload, not the download size of each page. Unicode ranges and the requested weights let the browser fetch only the faces needed by the displayed text. No extra Noto Latin, italic, WOFF, or other weight files are imported. The original font binaries are unchanged.

`globals.css` adds the script families before platform fallbacks, including the serif fallback chain. For these languages, letter spacing is normal and synthetic styles are disabled to preserve script shaping. The inherited body line height is 1.75; component-specific leading, table metrics and input dimensions remain in control of their own layout. Actual page layout still needs multilingual visual verification.

All five packages declare **SIL Open Font License 1.1**. Their original copyright notices and license texts are copied without modification beside this document:

- [Bengali](noto-sans-bengali-LICENSE.txt)
- [Myanmar](noto-sans-myanmar-LICENSE.txt)
- [Thai](noto-sans-thai-LICENSE.txt)
- [Devanagari](noto-sans-devanagari-LICENSE.txt)
- [Tamil](noto-sans-tamil-LICENSE.txt)

[manifest.json](manifest.json) records the pinned package versions, upstream repositories, each imported font's byte count and SHA256, and license SHA256. Preserve these notices when redistributing the application or font assets. Font package caches and the unimported families/weights are not copied into this repository.

References: [Fontsource installation and self-hosting](https://fontsource.org/docs/getting-started/install), [Fontsource subset behavior](https://fontsource.org/docs/getting-started/subsets). The exact original licenses above govern these files.

Printable payslips additionally bundle [Lohit Tamil](lohit-tamil-OFL.txt), unmodified from [Google Fonts source](https://github.com/google/fonts/tree/90abd17b4f97671435798b6147b698aa9087612f/ofl/lohittamil), licensed under SIL OFL 1.1. `public/fonts/Lohit-Tamil.ttf` SHA-256: `320d0959c0650998cd2e589b3368ad3319a0d106becb81b80c272a01dc48fe14`. The license text is also served at `/licenses/lohit-tamil-OFL.txt`. The font is restricted to Tamil characters in payslips; the Android offline print view carries the same file and license.
