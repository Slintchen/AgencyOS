import { useContext, type Ref } from "react";
import { MapSession } from "../../mapSession";
import { ArrowUpRight, X } from "lucide-react";

export function StudioHelp({ ref }: { ref: Ref<HTMLDialogElement> }) {
  const session = useContext(MapSession);
  return (
    <dialog className="ev-help" aria-label="操作说明" ref={ref}>
      <form method="dialog" className="tm-row">
        <h2>操作说明</h2>
        <button type="submit" aria-label="关闭操作说明">
          <X />
        </button>
      </form>
      <a href="/tactical-map.html?demo=events" target="_blank" rel="noopener noreferrer">
        打开事件示例 <ArrowUpRight />
      </a>
      <p>在新标签页练习。示例使用独立草稿，不会覆盖当前工程。</p>
      <h3>从地图创建事件</h3>
      <p>
        选择「事件」图层，用事件笔拖出矩形，让多个地格共用一个事件。也可以先框选地格，或选中棋子，再为它添加事件。窄屏上从「图层与事件」打开侧栏。
      </p>
      <p>
        按住 <kbd>Alt</kbd> 点击地格可定位事件。在事件图层点一下地图后，按 <kbd>V</kbd> 选择、
        <kbd>B</kbd> 绘制、<kbd>R</kbd> 擦除。右键点地格可复制或粘贴事件绑定。
      </p>
      <h3>编排事件蓝图</h3>
      <p>
        选择事件设置触发方式。选中节点后可添加下一步，用「属性」编辑内容。切换图层时不必离开蓝图，拖动地图和蓝图之间的分隔条可调整高度。
      </p>
      <h3>本机试跑</h3>
      <p>
        按 <kbd>F5</kbd>{" "}
        或选择「主持试跑」检查事件与变量。切到「玩家预览」核对玩家可见的内容。试跑不会写入编辑草稿，也不会发布到桌上。
      </p>
      <p>
        本机预演沿移动路线逐格检查踏入事件，实桌目前只检查落点。靠近后主动交互、变量变化触发监听是本机预演功能，实桌需由主持人手动触发。
      </p>
      <h3>保存工程</h3>
      <p>
        {session ? "点击「保存并返回」后，地图和事件才会写入剧本。" : "地图和事件一起保存在本机。"}
        用 <kbd>Ctrl + Z</kbd> 撤销、<kbd>Ctrl + Y</kbd>{" "}
        重做。清理浏览器数据前，请从「工程」导出副本。副本包含主持信息，请勿直接发给玩家。
      </p>
    </dialog>
  );
}
