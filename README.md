# Writing Skyline

Static browser prototype. Import a TrackBear progress export ZIP or JSON, choose a project/year/cutoff and square-root or raw heights, and download an STL. Choose a day, week, month or custom number of days per column. Plot daily counts, running totals from 1 January or column totals. Zigzag reverses alternate columns. Fit width includes margins and gaps. Fit height measures the tallest tower above the 10 mm base. Both height curves default to 25 mm at 1,000 words. Tower width, spacing and lettering affect the print. Colours, gradients and outlines are preview settings. The preview parses the exact exported STL bytes.

Import and geometry generation run locally in a Web Worker. No export is uploaded or persisted. Preferences are saved in local storage. The initial dataset is synthetic.

Run `npm ci`, `npm run dev`. Validate with `npm test`; build with `npm run build`. Deploy the `dist` directory as static assets. No backend or environment variables required.

STL coordinates are millimetres. Manifold joins the towers and base into a solid and adds raised lettering or cuts inset lettering. Check the displayed dimensions and inspect the STL in a slicer before printing. Browser preview is not a printability guarantee.

Inspired by github/gh-skyline. Uses Three.js, Manifold, fflate, Mona Sans and the bundled Helvetiker font; font licences are included in public/.

## Netlify

Connect this repository with the repository root as the base directory. `netlify.toml` runs `npm run build` and publishes only `dist/`. The build output contains the page, browser bundles, fonts, font licences and export-guide screenshots. Repository configuration, tests, dependencies and local exports are not published. Everything placed in `public/` is copied into the website, so keep that directory limited to intentional public assets.
