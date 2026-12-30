import { ImageResponse } from 'next/og'
import fs from 'fs'
import path from 'path'

export const alt = 'Chance Noonan, Founder & Operator of ORCACLUB'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// ImageResponse can't read the CSS variables in globals.css, so this uses its
// built-in Tailwind palette: cyan-300 is the same value as intelligence-cyan.
export default async function Image() {
  const logo = fs.readFileSync(path.join(process.cwd(), 'public', 'orcaclubpro.png'))
  const logoSrc = `data:image/png;base64,${logo.toString('base64')}`

  return new ImageResponse(
    (
      <div tw="flex w-full h-full bg-black items-center justify-between pl-20 pr-8">
        <div tw="flex flex-col">
          <div tw="flex text-3xl text-cyan-300 mb-8">Founder & Operator</div>
          <div tw="flex text-8xl text-white">Chance</div>
          <div tw="flex text-8xl text-white">Noonan</div>
          <div tw="flex w-16 h-1 bg-cyan-300 mt-10 mb-8" />
          <div tw="flex text-3xl text-gray-400">ORCACLUB, Orange County</div>
        </div>
        <img src={logoSrc} alt="" width={560} height={560} />
      </div>
    ),
    size
  )
}
