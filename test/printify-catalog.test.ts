import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizePrintifyProduct, type PrintifyProduct } from '../lib/printify/normalize'

test('normalizePrintifyProduct maps option hex colors, size order, and default images', () => {
  const raw: PrintifyProduct = {
    id: '6b1040008df2f743450f4d39',
    title: 'Keep Calm Cremation - Dark Humor Tee',
    description: '<p>Dark humor tee.</p><p>Product features</p><ul><li>100% cotton &amp; soft</li></ul>',
    tags: ['dark humor', 'tee'],
    visible: true,
    created_at: '2026-12-02 15:57:50+00:00',
    options: [
      {
        name: 'Colors',
        type: 'color',
        values: [
          { id: 928, title: 'Soft Pink', colors: ['#FFEAE5'] },
          { id: 874, title: 'White', colors: ['#FFFFFF'] },
        ],
      },
      {
        name: 'Sizes',
        type: 'size',
        values: [
          { id: 14, title: 'S' },
          { id: 15, title: 'M' },
          { id: 16, title: 'L' },
        ],
      },
    ],
    variants: [
      {
        id: 18541,
        title: 'White / M',
        price: 1882,
        is_enabled: true,
        is_available: true,
        options: [15, 874],
      },
      {
        id: 18542,
        title: 'White / L',
        price: 1882,
        is_enabled: true,
        is_available: true,
        options: [874, 16],
      },
      {
        id: 18468,
        title: 'Soft Pink / S',
        price: 2150,
        is_enabled: true,
        is_available: true,
        options: [928, 14],
      },
      {
        id: 99999,
        title: 'White / XS',
        price: 1882,
        is_enabled: false,
        is_available: true,
        options: [874, 13],
      },
    ],
    images: [
      {
        src: 'https://cdn.example.com/unpublished.jpg',
        is_default: true,
        is_selected_for_publishing: false,
        variant_ids: [18541, 18542],
      },
      {
        src: 'https://cdn.example.com/white-hanging.jpg',
        is_default: false,
        is_selected_for_publishing: true,
        variant_ids: [18541, 18542],
      },
      {
        src: 'https://cdn.example.com/white-default.jpg',
        is_default: true,
        is_selected_for_publishing: true,
        variant_ids: [18541, 18542],
      },
      {
        src: 'https://cdn.example.com/pink-default.jpg',
        is_default: true,
        is_selected_for_publishing: true,
        variant_ids: [18468],
      },
    ],
  }

  const product = normalizePrintifyProduct(raw)
  assert.ok(product)
  assert.equal(product.handle, 'keep-calm-cremation-dark-humor-tee-6b1040008df2f743450f4d39')
  assert.equal(product.category, 'apparel')
  assert.equal(product.featuredImage, 'https://cdn.example.com/white-default.jpg')
  assert.deepEqual(product.images, [
    'https://cdn.example.com/white-default.jpg',
    'https://cdn.example.com/white-hanging.jpg',
    'https://cdn.example.com/pink-default.jpg',
  ])
  assert.deepEqual(product.options.sizes, ['S', 'M', 'L'])
  assert.deepEqual(product.options.colors, [
    { name: 'Soft Pink', code: '#FFEAE5' },
    { name: 'White', code: '#FFFFFF' },
  ])
  assert.deepEqual(product.priceRange, { min: 18.82, max: 21.5, currency: 'USD' })
  assert.equal(product.variants.length, 3)
  assert.equal(product.variants[0]?.id, '18468')
  assert.equal(product.variants[0]?.image, 'https://cdn.example.com/pink-default.jpg')
  assert.equal(product.variants[1]?.id, '18541')
  assert.equal(product.variants[1]?.image, 'https://cdn.example.com/white-default.jpg')
  assert.equal(product.description, 'Dark humor tee.\nProduct features\n- 100% cotton & soft')
})

test('normalizePrintifyProduct returns null when no enabled available variants exist', () => {
  const product = normalizePrintifyProduct({
    id: 'prod-empty',
    title: 'Unavailable Poster',
    variants: [
      { id: 1, title: '12x18', price: 1500, is_enabled: false, is_available: true },
      { id: 2, title: '18x24', price: 2500, is_enabled: true, is_available: false },
    ],
  })
  assert.equal(product, null)
})

test('normalizePrintifyProduct infers prints and accessories categories without misclassifying t-shirts', () => {
  const poster = normalizePrintifyProduct({
    id: 'prod-poster',
    title: 'Archival Botanical Poster',
    variants: [{ id: 10, title: '18x24', price: 2400 }],
  })
  const mug = normalizePrintifyProduct({
    id: 'prod-mug',
    title: 'Masidy Ceramic Mug',
    variants: [{ id: 11, title: 'White / 11oz', price: 1600 }],
  })
  const artTee = normalizePrintifyProduct({
    id: 'prod-tee',
    title: 'Sleeping Angel - Dark Art T-Shirt',
    tags: ['gothic wall art', 'retro print'],
    variants: [{ id: 12, title: 'White / M', price: 1882 }],
  })

  assert.equal(poster?.category, 'prints')
  assert.equal(poster?.variants[0]?.color, 'Default')
  assert.equal(poster?.variants[0]?.size, '18x24')
  assert.equal(mug?.category, 'accessories')
  assert.equal(artTee?.category, 'apparel')
})
