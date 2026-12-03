import { db } from '../db/db'
import { CARD_NETWORKS, CATEGORIES, PLATFORMS } from '../db/types'
import type { Cadence, CardNetwork, Category, Platform } from '../db/types'
import { isValidISO } from './dates'
import type { ParsedReceipt } from './parser'

/** Optional bring-your-own-key vision extraction (OpenAI-compatible chat completions API). */
export interface VisionConfig {
  enabled: boolean
  baseUrl: string
  model: string
  apiKey: string
}

export const DEFAULT_VISION: VisionConfig = { enabled: false, baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' }

export async function getVisionConfig(): Promise<VisionConfig> {
  const row = await db.settings.get('vision')
  return { ...DEFAULT_VISION, ...((row?.value as Partial<VisionConfig> | undefined) ?? {}) }
}

async function toDataUrl(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale)
  c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c.toDataURL('image/jpeg', 0.85)
}

const PROMPT = `You extract subscription/billing details from a screenshot or receipt. Reply with ONLY a JSON object with these keys (omit unknown ones):
name (service name), price (number, base price per cycle in dollars, excluding tax), tax (number), cadence ("monthly"|"quarterly"|"annual"),
nextChargeDate (YYYY-MM-DD next renewal or bill due date), isTrial (boolean), trialEndDate (YYYY-MM-DD), autoConverts (boolean: trial turns into a paid charge),
cardLast4 (4 digits), cardNetwork ("Visa"|"Mastercard"|"Amex"|"Discover"|"Debit"|"Other"), email (account email), manageUrl (cancel/manage URL),
category (one of: ${CATEGORIES.join(', ')}), platform (one of: ${PLATFORMS.join(', ')}).`

const asStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const asNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const asDate = (v: unknown) => (typeof v === 'string' && isValidISO(v) ? v : undefined)

/** Validates untrusted model output into a ParsedReceipt. */
export function mapVisionJson(j: Record<string, unknown>): ParsedReceipt {
  const out: ParsedReceipt = {}
  const name = asStr(j.name)
  if (name) out.name = name.slice(0, 80)
  const price = asNum(j.price)
  if (price !== undefined) out.costCents = Math.round(price * 100)
  const tax = asNum(j.tax)
  if (tax !== undefined) out.taxCents = Math.round(tax * 100)
  if (j.cadence === 'monthly' || j.cadence === 'quarterly' || j.cadence === 'annual') out.cadence = j.cadence as Cadence
  out.nextChargeDate = asDate(j.nextChargeDate)
  out.trialEndDate = asDate(j.trialEndDate)
  if (typeof j.isTrial === 'boolean') out.isTrial = j.isTrial
  if (typeof j.autoConverts === 'boolean') out.autoConverts = j.autoConverts
  const l4 = asStr(j.cardLast4)?.replace(/\D/g, '')
  if (l4?.length === 4) out.cardLast4 = l4
  if (CARD_NETWORKS.includes(j.cardNetwork as CardNetwork)) out.cardNetwork = j.cardNetwork as CardNetwork
  const email = asStr(j.email)
  if (email && /^\S+@\S+\.\S+$/.test(email)) out.email = email.toLowerCase()
  const url = asStr(j.manageUrl)
  if (url && /^https?:\/\//i.test(url)) out.manageUrl = url
  if (CATEGORIES.includes(j.category as Category)) out.category = j.category as Category
  if (PLATFORMS.includes(j.platform as Platform)) out.platform = j.platform as Platform
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as ParsedReceipt
}

export async function extractWithVision(image: Blob, cfg: VisionConfig): Promise<ParsedReceipt> {
  if (!cfg.apiKey) throw new Error('Add your API key in Settings → Vision.')
  const url = `${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: await toDataUrl(image) } }] },
      ],
    }),
  })
  if (!res.ok) throw new Error(`Vision API error ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = await res.json()
  const content: string | undefined = body?.choices?.[0]?.message?.content
  if (!content) throw new Error('Vision API returned no content.')
  const json = JSON.parse(content.replace(/^```(?:json)?|```$/g, '').trim())
  return mapVisionJson(json)
}
