"""Render the implemented platform and live telemetry encryption path."""

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle


OUTPUT = Path(__file__).resolve().parent
WIDTH = 1240
PRINT_WIDTH = 180 / 25.4
INK = "#182536"
MUTED = "#49596d"
LINE = "#596b80"
BORDER = "#bec9d5"
PAPER = "#ffffff"
PANEL = "#f4f7fa"
ACCESS = "#eaf1f8"
QUERY = "#eaf5f1"
CRYPTO = "#f8f2e8"
BLUE = "#235585"
GREEN = "#285e51"
BROWN = "#72501e"

installed = {entry.name for entry in font_manager.fontManager.ttflist}
chinese = next(
    (name for name in ("Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Arial Unicode MS")
     if name in installed),
    None,
)
if chinese is None:
    raise RuntimeError("Install a font with Simplified Chinese glyphs, such as Noto Sans CJK SC.")
FONTS = [name for name in ("Arial", chinese, "DejaVu Sans") if name in installed]
plt.rcParams.update({"svg.fonttype": "none", "pdf.fonttype": 42, "font.family": FONTS})


class Diagram:
    def __init__(self, height, title, subtitle):
        self.figure = plt.figure(figsize=(PRINT_WIDTH, PRINT_WIDTH * height / WIDTH), facecolor=PAPER)
        self.ax = self.figure.add_axes((0, 0, 1, 1))
        self.ax.set(xlim=(0, WIDTH), ylim=(height, 0))
        self.ax.set_axis_off()
        self.inside = []
        self.text(40, 41, title, 40, weight="bold")
        self.text(42, 83, subtitle, 23, color=MUTED)

    @staticmethod
    def points(units):
        return units * PRINT_WIDTH * 72 / WIDTH

    def text(self, x, y, value, size=23, *, color=INK, weight="normal", align="left", within=None):
        node = self.ax.text(x, y, value, fontsize=self.points(size), color=color, weight=weight,
                            ha=align, va="center", zorder=5, parse_math=False)
        if within is not None:
            self.inside.append((node, within))
        return node

    def box(self, x, y, width, height, *, color=PAPER, edge=BORDER, radius=0):
        if radius:
            patch = FancyBboxPatch((x, y), width, height, boxstyle=f"round,pad=0,rounding_size={radius}")
        else:
            patch = Rectangle((x, y), width, height)
        patch.set(facecolor=color, edgecolor=edge, linewidth=self.points(1.8), zorder=1)
        self.ax.add_patch(patch)

    def arrow(self, x1, y1, x2, y2, *, color=LINE):
        self.ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle="-|>", color=color,
                                        mutation_scale=self.points(18), linewidth=self.points(2.4),
                                        shrinkA=0, shrinkB=0, zorder=3))

    def route(self, points, *, color=LINE):
        if len(points) > 2:
            self.ax.plot(*zip(*points[:-1]), color=color, linewidth=self.points(2.4), zorder=3)
        self.arrow(*points[-2], *points[-1], color=color)

    def rule(self, x1, y, x2):
        self.ax.plot((x1, x2), (y, y), color=BORDER, linewidth=self.points(1.4), zorder=3)

    def card(self, x, y, width, height, title, lines, *, fill=PAPER, accent=INK,
             center=False, title_size=27, body_size=23, radius=6):
        self.box(x, y, width, height, color=fill, radius=radius)
        bounds = x + 14, y + 5, x + width - 14, y + height - 5
        tx = x + width / 2 if center else x + 18
        alignment = "center" if center else "left"
        count = len(lines)
        body_offset = 26 if height < 82 else 31
        text_span = body_offset + (count - 1) * 28
        title_y = y + (height - text_span) / 2
        self.text(tx, title_y, title, title_size, color=accent, align=alignment, weight="bold", within=bounds)
        for i, line in enumerate(lines):
            self.text(tx, title_y + body_offset + i * 28, line, body_size, color=MUTED, align=alignment, within=bounds)

    def save(self, basename):
        self.figure.canvas.draw()
        renderer = self.figure.canvas.get_renderer()
        for text, bounds in self.inside:
            x0, y0 = self.ax.transData.transform(bounds[:2])
            x1, y1 = self.ax.transData.transform(bounds[2:])
            observed = text.get_window_extent(renderer)
            if observed.x0 < x0 or observed.x1 > x1 or observed.y0 < y1 or observed.y1 > y0:
                raise ValueError(f"Label does not fit its node: {text.get_text()}")
        for ext in ("pdf", "svg", "png"):
            self.figure.savefig(OUTPUT / f"{basename}.{ext}", dpi=300)
        plt.close(self.figure)


def architecture():
    d = Diagram(1000, "热轧智维系统架构", "设备级授权贯穿浏览器与智能体的采样查询")
    d.card(40, 125, 304, 141, "Vue 工作台",
           ["管理角色与设备授权", "数据趋势、回放与 AI 对话"], fill=ACCESS, accent=BLUE)
    d.box(388, 125, 812, 159, color=PANEL, radius=8)
    d.text(406, 151, "Pi Agent 服务", 27, weight="bold")
    d.text(1183, 151, "简单查询走快路径，复杂问题按需委派", 22, color=MUTED, align="right")
    for x, role, line in (
        (406, "主控智能体", "路由、调度与汇总"),
        (671, "数据智能体", "MCP 取数与自主补查"),
        (936, "运维智能体", "MCP 查询分级规程"),
    ):
        d.card(x, 178, 247, 72, role, [line], title_size=24, body_size=21, center=True)
    d.arrow(344, 196, 388, 196)
    d.route([(529.5, 250), (529.5, 268), (1059.5, 268), (1059.5, 250)])
    d.arrow(794.5, 268, 794.5, 250)

    d.box(40, 325, 1160, 380, color=PANEL, radius=12)
    d.text(61, 349, "Go 后端", 26, weight="bold")
    d.box(61, 374, 1118, 53, radius=6)
    d.text(620, 400, "网关验证用户会话或任务委派凭据", 26, align="center", weight="bold", within=(75,380,1165,421))
    d.arrow(191, 266, 191, 374)
    d.text(211, 302, "用户请求", 22, color=MUTED)
    d.arrow(792, 284, 792, 374)
    d.text(809, 305, "MCP 调用 · 短期角色凭据", 22, color=MUTED)

    d.card(61, 473, 337, 145, "RBAC 授权",
           ["用户、角色与设备范围", "合并设备组与单台设备权限", "派生主体类型与设备能力属性"], fill=ACCESS, accent=BLUE)
    d.card(450, 473, 341, 145, "授权数据查询",
           ["按设备和时窗读取密文", "逐段调用密码服务解密密钥", "AES-GCM 验证并解密采样"], fill=QUERY, accent=GREEN, body_size=22)
    d.card(843, 473, 336, 145, "采样写入与按天密钥管理",
           ["按设备和自然日分段（UTC+8）", "格 CP-ABE 加密每段数据密钥", "AES-GCM 逐条加密采样"], fill=CRYPTO, accent=BROWN, body_size=21)
    d.arrow(230, 427, 230, 473)
    d.arrow(398, 545, 450, 545, color=BLUE)
    d.arrow(620, 618, 620, 642, color=GREEN)
    d.box(61, 642, 1118, 43, color=PAPER, radius=5)
    d.text(620, 663, "返回采样前复核授权版本并记录审计，近期加密缓存命中也走此流程", 23,
           align="center", within=(75,645,1165,682))

    d.arrow(205, 704, 205, 752)
    d.text(226, 729, "授权与审计", 21, color=MUTED)
    d.arrow(603, 704, 603, 752)
    d.text(624, 729, "签发、加密与解密", 21, color=MUTED)
    d.arrow(1004, 704, 1004, 752)
    d.text(1022, 729, "读写采样密文", 21, color=MUTED)
    d.card(40, 752, 332, 132, "PostgreSQL",
           ["账号、授权与权限版本", "业务记录、审计与 Agent 会话"], body_size=22)
    d.card(402, 752, 423, 132, "Python 密码服务",
           ["签发端 · 主密钥与属性私钥签发", "在线端 · 格 CP-ABE 加密与解密"], fill=CRYPTO, accent=BROWN, body_size=22)
    d.card(855, 752, 345, 132, "MongoDB",
           ["密钥段头、采样密文批次", "历史日期密文与最新批次投影"], body_size=22)
    d.card(40, 914, 555, 62, "Redis", ["登录会话、最新密文与加密的近期读缓存"], title_size=22, body_size=19)
    d.card(625, 914, 575, 62, "MinIO", ["L2 运维手册密文与头像"], title_size=22, body_size=19)
    d.save("system-architecture")


def hybrid_encryption():
    d = Diagram(1070, "在线采样混合加密与授权查询", "格 CP-ABE 保护数据密钥，AES-GCM 保护每条采样")
    d.box(40, 124, 560, 791, color=PANEL, radius=12)
    d.box(640, 124, 560, 791, color=PANEL, radius=12)
    d.text(63, 153, "a  采样写入", 28, color=BROWN, weight="bold")
    d.text(663, 153, "b  授权查询", 28, color=GREEN, weight="bold")
    d.rule(61, 174, 579)
    d.rule(661, 174, 1179)

    d.card(63, 192, 514, 70, "一条设备采样", ["设备、采样时刻与指标值"], center=True, radius=18)
    d.arrow(277, 262, 277, 278)
    d.ax.add_patch(Polygon(((277, 278), (474, 325), (277, 372), (80, 325)),
                           facecolor=ACCESS, edgecolor=BORDER, linewidth=d.points(1.8), zorder=2))
    d.text(277, 319, "本设备当天已有", 24, align="center", weight="bold")
    d.text(277, 345, "活动密钥段？", 24, align="center", weight="bold")
    d.arrow(277, 372, 277, 402, color=BROWN)
    d.text(296, 386, "无", 20, color=BROWN)
    d.card(63, 402, 428, 124, "新建数据密钥段",
           ["随机生成 256 位数据密钥（DEK）", "用格 CP-ABE 加密 DEK", "将策略和 DEK 密文写入段头"], fill=CRYPTO, accent=BROWN, body_size=22)
    d.route([(474, 325), (553, 325), (553, 558)], color=BROWN)
    d.text(535, 303, "有，复用", 20, align="center", color=BROWN)
    d.arrow(277, 526, 277, 558, color=BROWN)
    d.card(63, 558, 514, 115, "AES-GCM 加密采样",
           ["复用活动段的 DEK，每条使用新随机数", "附加认证数据绑定设备、时间和密钥段头摘要"], fill=CRYPTO, accent=BROWN, body_size=21)
    d.arrow(320, 673, 320, 708, color=BROWN)
    d.card(63, 708, 514, 102, "MongoDB 保存采样密文",
           ["写入密文、随机数、段编号与设备状态", "按采样时刻保存批次"], body_size=22)
    d.text(64, 850, "按设备和北京时间（UTC+8）的自然日管理。", 22, color=MUTED, within=(63,824,578,873))
    d.text(64, 879, "跨天、服务重启或恢复采样后的首笔新建段。", 22, color=MUTED, within=(63,865,578,899))

    read = [
        (192, 62, "设备与时间范围", ["浏览器会话或数据智能体的委派凭据"], PAPER),
        (275, 76, "校验身份与设备权限", ["RBAC 解析授权，取主体属性和授权版本"], ACCESS),
        (372, 76, "读取 MongoDB 密文", ["按设备与时窗查询，再按密钥段分组"], PAPER),
        (469, 117, "逐段用格 CP-ABE 解密 DEK",
         ["按公参、主体与授权版本查找属性私钥", "缺失时按当前主体属性签发，再重试解密"], CRYPTO),
        (607, 76, "逐条用 AES-GCM 验证并解密", ["同一查询内，每个密钥段的 DEK 只解密一次"], QUERY),
        (704, 77, "复核授权版本并写入审计", ["授权变化或认证、审计失败时拒绝返回"], ACCESS),
        (802, 74, "返回授权采样", ["按时间排序，供页面展示或数据分析"], QUERY),
    ]
    for i, (y, height, title, lines, fill) in enumerate(read):
        d.card(663, y, 514, height, title, lines, fill=fill, accent=GREEN, title_size=25, body_size=21,
               radius=18 if i in (0, len(read) - 1) else 6)
        if i + 1 < len(read):
            d.arrow(920, y + height, 920, read[i + 1][0], color=GREEN)

    d.box(40, 940, 1160, 106, color=ACCESS, radius=8)
    d.text(61, 962, "RHF-01 采样密钥的访问策略", 24, weight="bold", color=BLUE)
    d.text(61, 996, "(actor:human OR actor:data) AND cap:telemetry.read@dev:RHF-01", 24,
           within=(54,976,1186,1016))
    d.text(61, 1025, "主体须是人工用户或数据智能体，并持有 RHF-01 的历史采样读取属性。", 22, color=MUTED,
           within=(54,1010,1186,1040))
    d.save("hybrid-encryption-flow")


if __name__ == "__main__":
    architecture()
    hybrid_encryption()
