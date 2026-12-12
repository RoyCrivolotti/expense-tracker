#!/usr/bin/env node
/**
 * Rasterise the icon drawings in public/icons into the PNGs the page and the manifest name.
 * Requires: npm install sharp (devDependency).
 */
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const root = path.resolve(import.meta.dirname, '..')

const outputs = [
  { from: 'public/icons/app-icon.svg', file: 'public/apple-touch-icon.png', size: 180, opaque: true },
  { from: 'public/icons/app-icon.svg', file: 'public/icons/icon-192.png', size: 192, opaque: true },
  { from: 'public/icons/app-icon.svg', file: 'public/icons/icon-512.png', size: 512, opaque: true },
  { from: 'public/icons/app-icon-maskable.svg', file: 'public/icons/icon-maskable-512.png', size: 512, opaque: true },
  { from: 'public/icons/app-icon-mono.svg', file: 'public/icons/icon-mono-512.png', size: 512, opaque: false },
  // For a browser that does not draw an SVG tab icon, or ignores the colour switch inside one.
  { from: 'public/favicon.svg', file: 'public/favicon-32.png', size: 32, opaque: false },
  // The iPhone app in ios/: its icon in the three appearances iOS asks for, and the mark its own screens draw.
  ...[
    { from: 'public/icons/app-icon.svg', name: 'AppIcon.appiconset/AppIcon.png', size: 1024, opaque: true },
    { from: 'ios/art/app-icon-dark.svg', name: 'AppIcon.appiconset/AppIcon-Dark.png', size: 1024, opaque: false },
    {
      from: 'public/icons/app-icon-mono.svg',
      name: 'AppIcon.appiconset/AppIcon-Tinted.png',
      size: 1024,
      opaque: false,
    },
    ...['Nest', 'Egg'].flatMap((mark) =>
      [2, 3].map((scale) => ({
        from: `ios/art/${mark.toLowerCase()}.svg`,
        name: `${mark}.imageset/${mark}-${scale}x.png`,
        size: 112 * scale,
        opaque: false,
      })),
    ),
  ].map(({ name, ...output }) => ({ ...output, file: `ios/Keel/Assets.xcassets/${name}` })),
]

for (const { from, file, size, opaque } of outputs) {
  const out = path.join(root, file)
  await mkdir(path.dirname(out), { recursive: true })
  const image = sharp(await readFile(path.join(root, from)), { density: 300 }).resize(size, size)
  // iOS paints a transparent pixel black, so the icons it reads carry no alpha channel at all.
  await (opaque ? image.flatten({ background: '#0f1115' }).removeAlpha() : image).png().toFile(out)
  console.log(`generate-icons: ${file} (${size}px)`)
}
