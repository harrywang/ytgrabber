/**
 * Copy the ffmpeg binary matching the target platform/arch into the packaged app.
 *
 * @ffmpeg-installer ships one package per platform-arch, and electron-builder
 * produces x64 and arm64 macOS builds from the same host, so the binary cannot
 * be chosen at install time. afterPack runs once per arch and before code
 * signing, which is what lets the copied binary get signed with the bundle.
 */

import { createRequire } from 'module'
import { cpSync, chmodSync, mkdirSync } from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)

// electron-builder's Arch enum, which is passed as a numeric value.
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

export default async function afterPack(context) {
  const platform = context.electronPlatformName // 'darwin' | 'win32' | 'linux'
  const arch = ARCH_NAMES[context.arch] ?? 'x64'

  const pkg = `@ffmpeg-installer/${platform}-${arch}`
  const binaryName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'

  let source
  try {
    source = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), binaryName)
  } catch {
    throw new Error(
      `Cannot bundle ffmpeg: ${pkg} is not installed. ` +
        `Add it to devDependencies so ${platform}-${arch} builds can ship a binary.`
    )
  }

  const resourcesDir =
    platform === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources')

  const destDir = path.join(resourcesDir, 'ffmpeg')
  mkdirSync(destDir, { recursive: true })

  const dest = path.join(destDir, binaryName)
  cpSync(source, dest)
  // pnpm skips the package's chmod postinstall, so set the bit ourselves.
  if (platform !== 'win32') chmodSync(dest, 0o755)

  console.log(`  Bundled ffmpeg for ${platform}-${arch}`)
}
