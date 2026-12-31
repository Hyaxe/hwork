/** Crops a picture to a small square, so it loads at once and stays far below the limit of the runtime. */
export async function square(file: Blob, size = 160) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => {
      throw Error('This picture could not be read.')
    })
    // An SVG may come without a size of its own.
    const width = image.naturalWidth || size
    const height = image.naturalHeight || size
    const side = Math.min(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size)
    return canvas.toDataURL('image/webp', 0.9)
  } finally {
    URL.revokeObjectURL(url)
  }
}
