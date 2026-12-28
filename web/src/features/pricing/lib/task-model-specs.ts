/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

/**
 * Structured generation limits for task-priced video models.
 *
 * The billing expression only describes price math (`seconds * 0.49`); the
 * duration range, resolution tiers and reference-material caps only exist in
 * the model description. This map keeps those facts structured so they can be
 * rendered as chips on the model card and as a spec table in the details view.
 *
 * Facts are copied from the same source as the model descriptions in the
 * `models` metadata table (see
 * governance/decisions/2026-12-28-starbridge-billing-display-standard.md).
 * When a model disappears upstream or a limit changes, update this map and the
 * description together; `scripts/pricing-display-audit.mjs` flags drift.
 */
export type TaskModelBilling = 'per_second' | 'per_video'

export type TaskModelSpec = {
  billing: TaskModelBilling
  /** Output resolutions in price-tier order; a single entry means fixed. */
  resolutions?: string[]
  minSeconds?: number
  maxSeconds?: number
  /** Fixed durations offered by per-video models (e.g. 4/6/8/15 s). */
  durationChoices?: number[]
  /** Per-video billing charges the same price across the whole range. */
  flatDurationPrice?: boolean
  maxImages?: number
  maxVideos?: number
  maxAudios?: number
  /** Combined cap across all reference materials. */
  maxMaterialsTotal?: number
  /** First N reference images are free; extra images are billed per image. */
  freeImages?: number
  extraImagePerImage?: boolean
  referenceVideoPerSecond?: boolean
  firstLastFrame?: boolean
  /** First/last frame cannot be combined with reference materials. */
  firstLastFrameExclusiveWithMaterials?: boolean
}

export const TASK_MODEL_SPECS: Record<string, TaskModelSpec> = {
  'Seedance2.0-按秒-B': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 15,
    firstLastFrame: true,
  },
  'Seedance2.0-Mini-按秒-B': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 15,
    firstLastFrame: true,
  },
  'Seedance2.0-Mini-按秒-B2': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 15,
    firstLastFrame: false,
  },
  'Seedance2.0-Flash-按秒-B': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 15,
    firstLastFrame: true,
  },
  'Seedance2.0-Flash-按秒-B2': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 15,
    firstLastFrame: false,
  },
  'Seedance2.5-按秒-B': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 4,
    maxSeconds: 30,
    firstLastFrame: true,
  },
  'Seedance2.5-按秒-B2': {
    billing: 'per_second',
    resolutions: ['480P', '720P', '1080P', '4K'],
    minSeconds: 5,
    maxSeconds: 30,
    firstLastFrame: false,
  },
  'Seedance2.5-Flash-按秒-B2': {
    billing: 'per_second',
    resolutions: ['480P'],
    minSeconds: 4,
    maxSeconds: 30,
    firstLastFrame: true,
  },
  'Seedance2.5-Flash-按秒-B3': {
    billing: 'per_second',
    resolutions: ['480P', '720P'],
    minSeconds: 5,
    maxSeconds: 30,
    firstLastFrame: false,
  },
  'Seedance2.5-720p-按次-B满参': {
    billing: 'per_video',
    resolutions: ['720P'],
    minSeconds: 5,
    maxSeconds: 30,
    flatDurationPrice: true,
    maxImages: 30,
    maxVideos: 10,
    maxAudios: 10,
    firstLastFrame: false,
  },
  'MiniMax-H3-按次-B': {
    billing: 'per_video',
    resolutions: ['768P', '2K'],
    minSeconds: 4,
    maxSeconds: 15,
    maxImages: 9,
    maxVideos: 3,
    maxAudios: 3,
  },
  'MiniMax-H3-768p-按次': {
    billing: 'per_video',
    resolutions: ['768P'],
    durationChoices: [4, 6, 8, 15],
    maxImages: 9,
    maxVideos: 3,
    maxAudios: 3,
  },
  'MiniMax-H3-768p-按秒': {
    billing: 'per_second',
    resolutions: ['768P'],
    minSeconds: 4,
    maxSeconds: 15,
    freeImages: 9,
    extraImagePerImage: true,
    referenceVideoPerSecond: true,
    firstLastFrame: true,
    firstLastFrameExclusiveWithMaterials: true,
  },
  'MiniMax-H3-按秒': {
    billing: 'per_second',
    resolutions: ['768P'],
    minSeconds: 4,
    maxSeconds: 15,
    freeImages: 5,
    extraImagePerImage: true,
    referenceVideoPerSecond: true,
    firstLastFrame: true,
    firstLastFrameExclusiveWithMaterials: true,
  },
  'MiniMax-H3-按秒-B': {
    billing: 'per_second',
    resolutions: ['480P', '608P', '768P', '1088P'],
    minSeconds: 4,
    maxSeconds: 15,
    maxImages: 9,
    maxVideos: 3,
    maxAudios: 3,
    maxMaterialsTotal: 12,
    firstLastFrame: false,
  },
}

export function getTaskModelSpec(
  modelName: string | undefined
): TaskModelSpec | undefined {
  if (!modelName) return undefined
  return TASK_MODEL_SPECS[modelName]
}

function isChinese(language: string): boolean {
  return language.toLowerCase().startsWith('zh')
}

function resolutionText(spec: TaskModelSpec, zh: boolean): string {
  const resolutions = spec.resolutions ?? []
  if (resolutions.length === 0) return ''
  if (resolutions.length === 1) {
    return zh ? `固定 ${resolutions[0]}` : `Fixed ${resolutions[0]}`
  }
  return resolutions.join(' / ')
}

function durationText(spec: TaskModelSpec, zh: boolean): string {
  if (spec.durationChoices?.length) {
    const choices = spec.durationChoices.join(' / ')
    return zh ? `${choices} 秒` : `${choices} s`
  }
  if (spec.minSeconds != null && spec.maxSeconds != null) {
    const range = `${spec.minSeconds}–${spec.maxSeconds}`
    if (zh) return spec.flatDurationPrice ? `${range} 秒同价` : `${range} 秒`
    return spec.flatDurationPrice ? `${range} s · same price` : `${range} s`
  }
  return ''
}

function limitsText(spec: TaskModelSpec, zh: boolean): string {
  const parts: string[] = []
  if (zh) {
    if (spec.maxImages != null) parts.push(`${spec.maxImages} 图`)
    if (spec.maxVideos != null) parts.push(`${spec.maxVideos} 视频`)
    if (spec.maxAudios != null) parts.push(`${spec.maxAudios} 音频`)
    if (parts.length === 0) return ''
    const base = `最多 ${parts.join(' / ')}`
    return spec.maxMaterialsTotal != null
      ? `${base}（合计 ≤${spec.maxMaterialsTotal}）`
      : base
  }
  if (spec.maxImages != null) parts.push(`${spec.maxImages} images`)
  if (spec.maxVideos != null) parts.push(`${spec.maxVideos} videos`)
  if (spec.maxAudios != null) parts.push(`${spec.maxAudios} audios`)
  if (parts.length === 0) return ''
  const base = `Up to ${parts.join(' / ')}`
  return spec.maxMaterialsTotal != null
    ? `${base} (total ≤${spec.maxMaterialsTotal})`
    : base
}

function freeImagesText(spec: TaskModelSpec, zh: boolean): string {
  if (spec.freeImages == null) return ''
  if (zh) {
    return spec.extraImagePerImage
      ? `前 ${spec.freeImages} 张参考图免费，超出每张另计`
      : `前 ${spec.freeImages} 张参考图免费`
  }
  return spec.extraImagePerImage
    ? `First ${spec.freeImages} reference images free, extras billed per image`
    : `First ${spec.freeImages} reference images free`
}

function firstLastFrameText(spec: TaskModelSpec, zh: boolean): string {
  if (spec.firstLastFrame === undefined) return ''
  if (spec.firstLastFrame) {
    if (!spec.firstLastFrameExclusiveWithMaterials) {
      return zh ? '支持首尾帧' : 'First/last frame supported'
    }
    return zh
      ? '支持首尾帧（不可与参考素材同用）'
      : 'First/last frame supported (not with reference media)'
  }
  return zh ? '不支持首尾帧' : 'First/last frame not supported'
}

/** Short, scannable chips shown on the model card instead of prose. */
export function taskModelSpecChips(
  spec: TaskModelSpec,
  language: string
): string[] {
  const zh = isChinese(language)
  const chips: string[] = []
  const resolution = resolutionText(spec, zh)
  if (resolution) chips.push(resolution)
  const duration = durationText(spec, zh)
  if (duration) chips.push(duration)
  const limits = limitsText(spec, zh)
  if (limits) chips.push(limits)
  const freeImages = freeImagesText(spec, zh)
  if (freeImages) chips.push(freeImages)
  if (spec.referenceVideoPerSecond) {
    chips.push(
      zh ? '参考视频同秒价' : 'Reference video at the same per-second rate'
    )
  }
  const firstLastFrame = firstLastFrameText(spec, zh)
  if (firstLastFrame) chips.push(firstLastFrame)
  return chips
}

export type TaskModelSpecRow = {
  key: string
  label: string
  value: string
}

/** Labeled rows for the details view's parameter table. */
export function taskModelSpecRows(
  spec: TaskModelSpec,
  language: string
): TaskModelSpecRow[] {
  const zh = isChinese(language)
  const rows: TaskModelSpecRow[] = []
  let billingValue: string
  if (spec.billing === 'per_second') {
    billingValue = zh ? '按秒计费' : 'Per second'
  } else {
    billingValue = zh ? '按条计费' : 'Per video'
  }
  rows.push({
    key: 'billing',
    label: zh ? '计费方式' : 'Billing',
    value: billingValue,
  })
  if (spec.resolutions?.length) {
    rows.push({
      key: 'resolutions',
      label: zh ? '分辨率' : 'Resolution',
      value: resolutionText(spec, zh),
    })
  }
  const duration = durationText(spec, zh)
  if (duration) {
    rows.push({
      key: 'duration',
      label: zh ? '时长' : 'Duration',
      value: duration,
    })
  }
  const limits = limitsText(spec, zh)
  if (limits) {
    rows.push({
      key: 'limits',
      label: zh ? '素材上限' : 'Reference material limits',
      value: limits,
    })
  }
  const freeImages = freeImagesText(spec, zh)
  if (freeImages) {
    rows.push({
      key: 'freeImages',
      label: zh ? '参考图' : 'Reference images',
      value: freeImages,
    })
  }
  if (spec.referenceVideoPerSecond) {
    rows.push({
      key: 'referenceVideo',
      label: zh ? '参考视频' : 'Reference video',
      value: zh
        ? '按秒计费，与视频单价相同'
        : 'Billed per second at the video rate',
    })
  }
  const firstLastFrame = firstLastFrameText(spec, zh)
  if (firstLastFrame) {
    rows.push({
      key: 'firstLastFrame',
      label: zh ? '首尾帧' : 'First & last frame',
      value: firstLastFrame,
    })
  }
  return rows
}
