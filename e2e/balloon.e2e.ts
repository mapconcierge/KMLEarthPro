import { test, expect } from '@playwright/test'
import { dropText } from './helpers'

/** 吹き出しに、ExtendedData と時刻が出る。BalloonStyle の $[...] も置き換わる */
const KML = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>b</name>
<Schema name="Trail" id="t"><SimpleField type="int" name="ele"><displayName><![CDATA[<i>標高</i>]]></displayName></SimpleField></Schema>
<Style id="s"><BalloonStyle><text><![CDATA[<b>$[name]</b> / $[Trail/ele/displayName]=$[Trail/ele] / $[holeNumber]]]></text></BalloonStyle></Style>
<Placemark><name>表</name><TimeStamp><when>1997-07-16</when></TimeStamp>
<ExtendedData><Data name="holeNumber"><displayName>ホール</displayName><value>7</value></Data><SchemaData schemaUrl="#t"><SimpleData name="ele">10</SimpleData></SchemaData></ExtendedData>
<Point><coordinates>139,35</coordinates></Point></Placemark>
<Placemark><name>型紙</name><styleUrl>#s</styleUrl>
<ExtendedData><Data name="holeNumber"><value>3</value></Data><SchemaData schemaUrl="#t"><SimpleData name="ele">20</SimpleData></SchemaData></ExtendedData>
<Point><coordinates>140,35</coordinates></Point></Placemark>
</Document></kml>`

test('吹き出しに ExtendedData と時刻を出す', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'b.kml', KML)
  const name = (text: string) => page.getByRole('button', { name: new RegExp(`● ${text}`) })
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  const balloon = page.locator('.kml-balloon-body')

  await name('表').click()
  await expect(balloon.locator('tr')).toHaveText(['ホール7', '標高10'])
  await expect(balloon.locator('.kml-time, p')).toContainText('時刻: 1997-07-16')
  await page.screenshot({ path: test.info().outputPath('table.png') })

  await name('型紙').click()
  await expect(balloon).toHaveText('型紙 / 標高=20 / 3')
})
