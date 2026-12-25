import { normalizeMac } from '../db.ts'

const API = 'https://api.vanmoof-api.com/v8'
const API_KEY = 'fcb38d47-f14b-30cf-843b-26283f6a5819'

export interface AccountBike {
  mac: string
  name: string | null
  frame: string | null
  userKey: string
  userKeyID: number
}

export type Send = (method: string, path: string, headers: Record<string, string>) => Promise<{ status: number; body: string }>

const direct: Send = async (method, path, headers) => {
  const res = await fetch(API + path, { method, headers })
  return { status: res.status, body: await res.text() }
}

async function call(send: Send, method: string, path: string, headers: Record<string, string>): Promise<any> {
  let res: Awaited<ReturnType<Send>>
  try {
    res = await send(method, path, { 'Api-Key': API_KEY, ...headers })
  } catch {
    throw new Error('Can\'t reach the VanMoof servers. Check this computer\'s internet connection.')
  }
  if (res.status === 401) throw new Error('VanMoof didn\'t accept that email and password.')
  if (res.status < 200 || res.status > 299) throw new Error(`The VanMoof servers answered with an error (${res.status}).`)
  return JSON.parse(res.body)
}

export async function importVanMoofAccount(email: string, password: string, send: Send = direct): Promise<AccountBike[]> {
  const basic = Buffer.from(`${email}:${password}`).toString('base64')
  const auth = await call(send, 'POST', '/authenticate', { Authorization: `Basic ${basic}` })
  const token = auth?.token
  if (!token) throw new Error('VanMoof didn\'t accept that email and password.')

  const data = await call(send, 'GET', '/getCustomerData?includeBikeDetails', { Authorization: `Bearer ${token}` })
  const bikes = data?.data?.bikeDetails ?? []
  const out: AccountBike[] = []
  for (const b of bikes) {
    const mac = normalizeMac(String(b?.macAddress ?? ''))
    const userKey = String(b?.key?.encryptionKey ?? '').replace(/[\s:-]/g, '').toLowerCase()
    const userKeyID = Number(b?.key?.userKeyId)
    if (!mac || !/^[0-9a-f]{32}$/.test(userKey) || !Number.isFinite(userKeyID)) continue
    out.push({ mac, name: b?.name ? String(b.name).slice(0, 40) : null, frame: b?.frameNumber ? String(b.frameNumber) : null, userKey, userKeyID })
  }
  if (!out.length) throw new Error('No bikes with a usable key are linked to this VanMoof account.')
  return out
}
