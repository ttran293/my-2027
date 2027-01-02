import '@fontsource-variable/karla'
import localFont from 'next/font/local'
import './style.css'

const titleFont = localFont({
  src: [
    {
      path: '../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
      style: 'normal',
    },
    {
      path: '../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2',
      style: 'italic',
    },
  ],
  variable: '--font-title',
  adjustFontFallback: 'Times New Roman',
})
export const metadata = { title: 'my 2027' }
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={titleFont.variable}>
      <body>{children}</body>
    </html>
  )
}
