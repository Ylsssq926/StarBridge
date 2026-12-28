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
import { describe, expect, it } from 'vitest'

import {
  TASK_MODEL_SPECS,
  getTaskModelSpec,
  taskModelSpecChips,
  taskModelSpecRows,
  type TaskModelSpec,
} from '../lib/task-model-specs'

function requireSpec(modelName: string): TaskModelSpec {
  const spec = getTaskModelSpec(modelName)
  if (!spec) throw new Error(`missing task model spec: ${modelName}`)
  return spec
}

describe('task model specs', () => {
  it('describes a per-video Seedance model in Chinese', () => {
    const spec = requireSpec('Seedance2.5-720p-按次-B满参')
    expect(taskModelSpecChips(spec, 'zhCN')).toEqual([
      '固定 720P',
      '5–30 秒同价',
      '最多 30 图 / 10 视频 / 10 音频',
      '不支持首尾帧',
    ])
  })

  it('localizes chips for non-Chinese locales', () => {
    const spec = requireSpec('Seedance2.5-按秒-B2')
    expect(taskModelSpecChips(spec, 'en')).toEqual([
      '480P / 720P / 1080P / 4K',
      '5–30 s',
      'First/last frame not supported',
    ])
  })

  it('lists free reference images, reference video pricing and the first/last frame caveat', () => {
    const spec = requireSpec('MiniMax-H3-768p-按秒')
    expect(taskModelSpecChips(spec, 'zhCN')).toEqual([
      '固定 768P',
      '4–15 秒',
      '前 9 张参考图免费，超出每张另计',
      '参考视频同秒价',
      '支持首尾帧（不可与参考素材同用）',
    ])
  })

  it('lists fixed duration choices and the combined material cap', () => {
    const choices = taskModelSpecChips(
      requireSpec('MiniMax-H3-768p-按次'),
      'zhCN'
    )
    expect(choices).toContain('4 / 6 / 8 / 15 秒')
    expect(choices).toContain('最多 9 图 / 3 视频 / 3 音频')

    const rows = taskModelSpecRows(requireSpec('MiniMax-H3-按秒-B'), 'zhCN')
    expect(rows).toContainEqual({
      key: 'limits',
      label: '素材上限',
      value: '最多 9 图 / 3 视频 / 3 音频（合计 ≤12）',
    })
  })

  it('builds the details parameter rows', () => {
    const rows = taskModelSpecRows(
      requireSpec('Seedance2.5-720p-按次-B满参'),
      'zhCN'
    )
    expect(rows).toEqual([
      { key: 'billing', label: '计费方式', value: '按条计费' },
      { key: 'resolutions', label: '分辨率', value: '固定 720P' },
      { key: 'duration', label: '时长', value: '5–30 秒同价' },
      {
        key: 'limits',
        label: '素材上限',
        value: '最多 30 图 / 10 视频 / 10 音频',
      },
      { key: 'firstLastFrame', label: '首尾帧', value: '不支持首尾帧' },
    ])
  })

  it('has a spec for every video task model on sale', () => {
    const names = Object.keys(TASK_MODEL_SPECS)
    expect(names).toHaveLength(15)
    for (const name of names) {
      expect(getTaskModelSpec(name)?.resolutions?.length).toBeGreaterThan(0)
    }
    expect(getTaskModelSpec('unknown-model')).toBeUndefined()
  })
})
