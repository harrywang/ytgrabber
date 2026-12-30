/**
 * Sign the macOS app with the exact certificate electron-builder selected.
 *
 * electron-builder's own signer passes only the certificate's name to codesign,
 * which fails as "ambiguous" when the keychain holds two certificates with the
 * same name (e.g. after a renewal). The options it hands to a custom signer
 * carry the SHA-1 fingerprint instead, which is always unique.
 *
 * To choose a particular certificate, set CSC_NAME to its fingerprint from
 * `security find-identity -v -p codesigning`.
 */

import path from 'path'
import { signAsync } from '@electron/osx-sign'

const MAX_ATTEMPTS = 3

export default async function signMac(options) {
  if (!options.identity) {
    // No certificate on this machine. Intel apps run unsigned; Apple Silicon
    // needs at least an ad-hoc signature, and without a Team ID the hardened
    // runtime would stop the app from loading Electron.
    if (!path.basename(path.dirname(options.app)).includes('arm64')) {
      console.log('  No signing certificate found: leaving the app unsigned')
      return
    }
    console.log('  No signing certificate found: using an ad-hoc signature')
    const { optionsForFile } = options
    return signAsync({
      ...options,
      identity: '-',
      optionsForFile: (file) => ({ ...optionsForFile?.(file), hardenedRuntime: false }),
    })
  }

  // Apple's timestamp server fails now and then, so retry like electron-builder does.
  for (let attempt = 1; ; attempt++) {
    try {
      return await signAsync(options)
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error
      console.log(`  Signing failed, retrying (${attempt}/${MAX_ATTEMPTS - 1}): ${error.message}`)
      await new Promise((resolve) => setTimeout(resolve, 5000 * attempt))
    }
  }
}
