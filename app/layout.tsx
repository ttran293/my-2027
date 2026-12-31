import '@fontsource-variable/inter'
import './style.css'
export const metadata = { title: 'my 2027' }
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
