/** Validate and crop one selected profile image before sending it to the Host. */

const MAX_INPUT_BYTES = 5 * 1024 * 1024
const MAX_OUTPUT_CHARS = 96_000
const MAX_OUTPUT_BYTES = 64 * 1024
const OUTPUT_EDGE = 256
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

/** Localized categories for profile image selection failures. */
export type AvatarFileErrorKind = 'invalid' | 'too-large'

/** Failure raised while validating or encoding a selected profile image. */
export class AvatarFileError extends Error {
  /**
   * @param kind - user-facing failure category.
   * @param options - optional decode cause.
   */
  constructor(readonly kind: AvatarFileErrorKind, options?: ErrorOptions) {
    super(kind === 'too-large' ? 'The profile image is too large.' : 'Choose a PNG, JPEG, or WebP image.', options)
  }
}

/**
 * Encode a centered square WebP avatar within the Host's data URL limit.
 * @param file - selected local image.
 * @returns bounded image data URL.
 * @throws when the file is unsupported, too large, or cannot be decoded.
 */
export async function encodeAvatarFile(file: File): Promise<string> {
  if (!ACCEPTED_TYPES.has(file.type)) throw new AvatarFileError('invalid')
  if (file.size > MAX_INPUT_BYTES) throw new AvatarFileError('too-large')
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) }
  catch (error) { throw new AvatarFileError('invalid', { cause: error }) }
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    if (side < 1) throw new AvatarFileError('invalid')
    const x = Math.floor((bitmap.width - side) / 2)
    const y = Math.floor((bitmap.height - side) / 2)
    const canvas = document.createElement('canvas')
    canvas.width = OUTPUT_EDGE
    canvas.height = OUTPUT_EDGE
    const context = canvas.getContext('2d')
    if (context === null) throw new AvatarFileError('invalid')
    context.drawImage(bitmap, x, y, side, side, 0, 0, OUTPUT_EDGE, OUTPUT_EDGE)
    let blob: Blob | undefined
    for (const quality of [0.84, 0.72, 0.6, 0.48]) {
      const candidate = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => {
          if (value === null) reject(new AvatarFileError('invalid'))
          else resolve(value)
        }, 'image/webp', quality)
      })
      if (candidate.size <= MAX_OUTPUT_BYTES) {
        blob = candidate
        break
      }
    }
    if (blob === undefined) throw new AvatarFileError('too-large')
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(blob.type)) throw new AvatarFileError('invalid')
    const dataUrl = await readDataUrl(blob)
    if (dataUrl.length > MAX_OUTPUT_CHARS) throw new AvatarFileError('too-large')
    return dataUrl
  } finally {
    bitmap.close()
  }
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new AvatarFileError('invalid'))
    }, { once: true })
    reader.addEventListener('error', () => { reject(new AvatarFileError('invalid')) }, { once: true })
    reader.readAsDataURL(blob)
  })
}
