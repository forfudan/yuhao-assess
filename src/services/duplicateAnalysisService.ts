/**
 * 重碼分析服務
 * 處理重碼率計算、重碼統計和重碼報告生成
 */

import { calculateStaticDuplicates } from '@forfudan/yuhao-metrics'

import {
  過濾自定義字符集,
  getTheoreticalCharsetSize,
  type 漢字集名稱型别,
  charsetInfo,
  取字符集説明,
} from './charsetService'
import type { 碼表型别, 頻率數據型别 } from '../types/index'

/**
 * ⚠️ **這兩支動態選重率還没切到 `@forfudan/yuhao-metrics`，不是漏了。**
 *
 * 庫裏有對得上的 `calculateDynamicSelection`（`byFrequency`／`asListed`）與
 * `calculateDynamicSelectionFromSelectionKeys`，公式同義，但 2026-12-05 拿四個真方案
 * ×五個字頻量過：60 格裏 3 格差 1–2 ULP（最大 3.5e-18，求和順序造成），而方案存檔存的
 * 是**全精度**、`pnpm recompute` 又是 `JSON.stringify` 精確比對——切過去會把那幾個方案
 * 的存檔數字改掉（例如 wubi-86 的 `北語簡體動態選重率/全碼`
 * `0.003417813394206839` → `…838`）。
 *
 * 要切就連帶重跑 `pnpm recompute` 回寫 `yuhao-assess-data`，那是作者的決定。
 */

/**
 * 計算某個字頻數據下的動態選重率
 * @param 碼表 碼表（每個字符對應唯一編碼）
 * @param 字頻數據 字頻數據
 * @param 是否按字頻排序 是否按字頻重新排序，false 表示保持原始碼表排序
 * @returns 動態重碼率（0-1之間的小數）
 */
export function 計算動態選重率(
  碼表: 碼表型别,
  字頻數據: 頻率數據型别,
  是否按字頻排序: boolean = true
): number {
  const codeToCharFreqs = new Map<string, Array<{ char: string; freq: number }>>()

  for (const [char, codes] of 碼表.entries()) {
    const code = codes[0]
    if (code) {
      const freq = 字頻數據[char] || 0

      if (!codeToCharFreqs.has(code)) {
        codeToCharFreqs.set(code, [])
      }
      codeToCharFreqs.get(code)!.push({ char, freq })
    }
  }

  let totalDupFreq = 0

  for (const charFreqs of codeToCharFreqs.values()) {
    if (charFreqs.length > 1) {
      if (是否按字頻排序) {
        charFreqs.sort((a, b) => b.freq - a.freq)
      }

      const groupTotalFreq = charFreqs.reduce((sum, item) => sum + item.freq, 0)
      const firstChar = charFreqs[0]
      if (firstChar) {
        totalDupFreq += groupTotalFreq - firstChar.freq
      }
    }
  }

  let totalFreq = 0
  for (const [char] of 碼表.entries()) {
    totalFreq += 字頻數據[char] || 0
  }

  return totalFreq > 0 ? totalDupFreq / totalFreq : 0
}

/**
 * 從原始碼表（爲經過排序，帶選重鍵）計算動態選重率
 * 適用於 fullWithSelection 和 shortWithSelection 碼表
 * @param 全碼加選重鍵表 帶選重鍵的碼表（編碼末尾包含選重數字 2-9）
 * @param 字頻數據 字頻數據
 * @returns 動態重碼率（0-1之間的小數）
 */
export function 計算原始碼表的動態選重率(全碼加選重鍵表: 碼表型别, 字頻數據: 頻率數據型别): number {
  let totalDupFreq = 0
  let totalFreq = 0

  for (const [char, codes] of 全碼加選重鍵表.entries()) {
    const code = codes[0]
    if (!code) continue

    const freq = 字頻數據[char] || 0
    totalFreq += freq

    // 檢查編碼最後一位是否爲數字 0-9（表示需要選重）
    const lastChar = code.slice(-1)
    const isSelection = /[0-9]/.test(lastChar)

    if (isSelection) {
      totalDupFreq += freq
    }
  }

  return totalFreq > 0 ? totalDupFreq / totalFreq : 0
}
/**
 * 某字符集的重碼數據介面
 */
export interface 某字符集的重碼數據介面 {
  /** 指定的字符集 */
  charset: 漢字集名稱型别
  /** 字符集名稱 */
  charsetName: string
  description: string
  /** 理論字符集大小（該字符集應該有的總字符數） */
  theoreticalSize: number
  /** 實際有編碼的字符數（方案中收録的字符數） */
  totalChars: number
  /** 重碼字數（所有重碼字符的總數） */
  duplicateCount: number
  /** 重碼組數（有多少個編碼存在重碼） */
  duplicateGroupCount: number
  /** 重碼字佔全部字符數量的比例 */
  duplicateRate: number
  /** 唯一編碼數量 */
  uniqueCodes: number
  codeEfficiency: number
}

/**
 * 計算某字符集的重碼數據
 * @param 全碼表 單字全碼表
 * @param 字符集 字符集類型
 * @returns 重碼統計結果
 */
export async function 計算某字符集的重碼數據(
  全碼表: 碼表型别,
  字符集: 漢字集名稱型别
): Promise<某字符集的重碼數據介面> {
  const charset = await 過濾自定義字符集(字符集, new Set(全碼表.keys()))

  // 重碼統計算的是 `@forfudan/yuhao-metrics`（Rust → wasm）。本檔從前自己寫了一份，
  // 與庫裏的 `static_duplicates` 逐條同義——**同一個公式不留兩份**。
  //
  // **字集過濾仍歸 `charsetService`**：哪些字算在集内是這個倉自己的定義
  // （`public/settings/charsets.json` ＋ 使用者的自定義字集），不是指標公式；
  // 理論字集大小同理，庫裏没有也不該有。過濾好的集合交給庫，庫只管數。
  const 統計 = await calculateStaticDuplicates(全碼表, charset)

  const theoreticalSize = await getTheoreticalCharsetSize(字符集)
  const info = charsetInfo[字符集]
  return {
    charset: 字符集,
    charsetName: info.name,
    description: await 取字符集説明(字符集),
    theoreticalSize,
    totalChars: 統計.totalChars,
    duplicateCount: 統計.duplicateCount,
    duplicateGroupCount: 統計.duplicateGroups,
    // 字符一個都没有時庫回 NaN，而存檔那一欄歷來是 0。
    duplicateRate: 統計.totalChars > 0 ? 統計.duplicateRate : 0,
    uniqueCodes: 統計.uniqueCodes,
    codeEfficiency: 統計.totalChars > 0 ? 統計.uniqueCodes / 統計.totalChars : 0,
  }
}
