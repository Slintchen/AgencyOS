# Run after build-artist.mjs. Requires psd-tools, Pillow, Playwright and Chromium.
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
from PIL import Image, ImageDraw
from psd_tools import PSDImage

root = Path(__file__).resolve().parents[2]
folder = root / '.runtime'
site = folder / 'artist-site'
site.mkdir(exist_ok=True)


def make_psd(body, guide):
    doc = PSDImage.new('RGBA', body.size, (0, 0, 0, 0))
    doc.create_pixel_layer(body, opacity=168).name='01 参考素体 · 交稿前隐藏'
    doc.create_pixel_layer(guide, opacity=110).name='02 对齐线 · 交稿前隐藏'
    doc.create_pixel_layer(Image.new('RGBA', body.size)).name='03 在这里绘制'
    output = BytesIO()
    doc.save(output)
    output.seek(0)
    check = PSDImage.open(output)
    assert check.size == body.size and len(check) == 3
    assert check[0].topil().convert('RGBA').tobytes() == body.tobytes()
    assert check[1].topil().convert('RGBA').tobytes() == guide.tobytes()
    assert not check[2].topil().getbbox()
    return output.getvalue()


def icon(size):
    im=Image.new('RGB',(size,size),'#1c232e')
    draw=ImageDraw.Draw(im)
    for x,y in [(4,4),(4,13),(13,13),(15,2)]:
        side = 5 if x==15 else 7
        draw.rectangle((x*size//24,y*size//24,(x+side)*size//24-1,(y+side)*size//24-1),fill='#79e4c6')
    im.save(site / f'icon-{size}.png')


intro = '''AgencyOS 画师工作台 · 平板版

解压到平板上的固定文件夹。有两种开始方式。

用绘画软件
在支持 PSD 图层的绘画软件中导入一份分层模板。Q 版每帧 32×32，LPC 每帧 64×64，有 A 和 B 两种体型。先复制一份模板留底。点选最上层「03 在这里绘制」，用无抗锯齿的 1 像素笔刷绘制。提交时只显示自己的部件，隐藏参考素体、辅助线和不透明背景。每个部件单独导出透明 PNG，保留整个画布，不裁边、不缩放。如果软件不读 PSD，用同一文件夹里的 PNG 分层导入，在新建的透明图层上画即可。

用触屏工作台
将「画师工作台.html」保存到本机，用能运行本地网页的浏览器打开。若系统只能预览文件、显示白屏或按钮不能点，可直接使用分层模板或让组织者提供网页链接。网页内点「部件」选风格及部件，开启「基础素体」隐藏原来的衣服和发型。也可以导入自己绘制的底图。
单指或笔绘制，双指移动和缩放，点倍率恢复全图。触控笔能被识别时，可开「仅用笔」防止手指落笔。点上一帧和下一帧切换动作，「微调」每次移动一个像素。
「导出素材」可保存完整 PNG。需要换设备或继续画，请另外保存工程 JSON，之后从「导入」重新打开。草稿只保存在当前浏览器，清理缓存或更换文件路径可能丢失。工程包含自定义参考图，交稿通常只需发原始 PNG 文件。

排版
正面、向左、向右、背面各一行，依次是迈步 A、站立、迈步 B。最后一行只在中间画倒地，左右留空。Q 版整图 96×160，脚底 (16,31)。LPC 整图 192×320，脚底 (32,62)。
LPC 署名与许可见 LPC-64px 文件夹内的 LPC-CREDITS.txt。若沿用或改绘 LPC 素材，请保留相应的来源与署名。新作品署名和许可由作者确认。
'''

def templates(z):
    """Use the actual shipped offline application for both styles and LPC builds."""
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.getenv('ARTIST_BROWSER', 'chromium'))
        page = browser.new_page(offline=True, reduced_motion='reduce', viewport={'width':1440, 'height':900})
        page.goto((folder / 'AgencyOS-画师工作台.html').as_uri())

        def press(name):
            page.get_by_role('button', name=name, exact=True).click()

        def asset(button, name):
            with page.expect_download() as result:
                press(button)
            content = result.value.path().read_bytes()
            z.writestr(name, content)
            if name.endswith('.png'):
                return Image.open(BytesIO(content)).convert('RGBA')

        for n in (64, 32):
            prefix = 'LPC-64px/' if n == 64 else 'Q版-32px/'
            if n == 32:
                press('Q 版 · 32')
            press('基础素体')
            for form in ('AB' if n == 64 else 'A'):
                if form == 'B':
                    page.get_by_label('体型', exact=True).select_option('female')
                press('绘制模板')
                body = asset('参考人偶 PNG', f'{prefix}参考素体-{form}.png')
                if form == 'A':
                    guide = asset('对齐辅助线 PNG', prefix+'对齐辅助线.png')
                    empty = asset('空白透明 PNG', prefix+'空白素材层.png')
                    assert empty.size == guide.size == (n*3, n*5) and not empty.getbbox()
                    if n == 64:
                        asset('下载 LPC 参考素材署名', prefix+'LPC-CREDITS.txt')
                assert body.size == guide.size and body.getbbox()
                z.writestr(f'{prefix}分层模板-{form}.psd', make_psd(body, guide))
                page.get_by_title('关闭', exact=True).click()
        browser.close()


if __name__ == '__main__':
    for size in (192,512):
        icon(size)
    with ZipFile(folder/'AgencyOS-工作台静态站点.zip','w',compression=ZIP_DEFLATED) as z:
        for name in ['index.html', 'worker.js','manifest.webmanifest','icon-192.png','icon-512.png']:
            z.write(site/name, name)
    target = folder / 'AgencyOS-平板画师包.zip'
    with ZipFile(target,'w',compression=ZIP_DEFLATED) as z:
        z.writestr('先读我.txt',intro.encode('utf-8-sig'))
        z.write(folder / 'AgencyOS-画师工作台.html','画师工作台.html')
        templates(z)
    with ZipFile(target) as z:
        assert not z.testzip() and len([n for n in z.namelist() if n.endswith('.psd')])==3
        print(target, target.stat().st_size,z.namelist())
