#!/usr/bin/env python3
"""Render clean, minimalist academic figures for thesis & journal paper.

Outputs vector PDF/SVG and 300-DPI PNG into docs/figures/:
  - system-architecture.{pdf,svg,png}
  - hybrid-encryption-flow.{pdf,svg,png}
"""
from __future__ import annotations

from pathlib import Path
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Arc, Ellipse, FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle
import matplotlib.patheffects as pe

OUTPUT = Path(__file__).resolve().parent

# Restrained academic publication palette (high-contrast, grayscale-safe)
PAPER = "#FFFFFF"
ZONE_BG = "#F8FAFC"
INK = "#0F172A"
MUTED = "#475569"
LINE = "#334155"
DASH = "#94A3B8"

RBAC_BG = "#EDF4FC"
RBAC_EDGE = "#2B5C8F"
RBAC_INK = "#1E4670"

CRYPTO_BG = "#FDF6EA"
CRYPTO_EDGE = "#A16207"
CRYPTO_INK = "#7C4A03"

STORE_BG = "#F0F6F3"
STORE_EDGE = "#3B6E57"
STORE_INK = "#274E3D"

HEADER_FONT = ["STHeiti", "Helvetica Neue", "Arial"]
BODY_FONT = ["Hiragino Sans GB", "Helvetica Neue", "Arial"]
MATH_FONT = ["Times New Roman", "STIXGeneral"]

plt.rcParams["pdf.fonttype"] = 42
plt.rcParams["ps.fonttype"] = 42
plt.rcParams["svg.fonttype"] = "none"
plt.rcParams["mathtext.fontset"] = "stix"
plt.rcParams["axes.unicode_minus"] = False


class CleanAcademicDiagram:
    def __init__(self, width: int = 1280, height: int = 690):
        self.w = width
        self.h = height
        fig_w = 10.6
        fig_h = fig_w * height / width
        self.scale = (fig_w * 72.0) / width
        self.figure = plt.figure(figsize=(fig_w, fig_h), dpi=300, facecolor=PAPER)
        self.ax = self.figure.add_axes([0, 0, 1, 1], facecolor=PAPER)
        self.ax.set_xlim(0, width)
        self.ax.set_ylim(height, 0)
        self.ax.axis("off")
        self.inside: list[tuple[plt.Text, tuple[float, float, float, float]]] = []

    def pt(self, px: float) -> float:
        return px * self.scale

    def text(
        self,
        x: float,
        y: float,
        s: str,
        size: float,
        *,
        color: str = INK,
        weight: str = "normal",
        align: str = "left",
        va: str = "center",
        header: bool = False,
        math: bool = False,
        halo: bool = False,
        within: tuple[float, float, float, float] | None = None,
        zorder: int = 6,
    ):
        family = MATH_FONT if math else (HEADER_FONT if header else BODY_FONT)
        t = self.ax.text(
            x,
            y,
            s,
            fontsize=self.pt(size),
            color=color,
            fontweight=weight,
            fontfamily=family,
            ha=align,
            va=va,
            zorder=zorder,
            parse_math=math,
        )
        if halo:
            t.set_path_effects([pe.withStroke(linewidth=self.pt(5.0), foreground=PAPER)])
        if within is not None:
            self.inside.append((t, within))
        return t

    def zone(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        title: str,
        *,
        fill: str = ZONE_BG,
        edge: str = DASH,
        title_color: str = INK,
        dashed: bool = True,
        lw: float = 1.6,
        radius: float = 10,
        subtitle: str | None = None,
        zorder: int = 1,
    ):
        patch = FancyBboxPatch((x, y), w, h, boxstyle=f"round,pad=0,rounding_size={radius}")
        patch.set(
            facecolor=fill,
            edgecolor=edge,
            linewidth=self.pt(lw),
            linestyle=(0, (5, 3.5)) if dashed else "solid",
            zorder=zorder,
        )
        self.ax.add_patch(patch)
        self.text(x + 18, y + 22, title, 18.5, color=title_color, weight="bold", header=True, zorder=zorder + 2)
        if subtitle:
            self.text(x + w - 18, y + 22, subtitle, 14.5, color=MUTED, align="right", zorder=zorder + 2)

    def card(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        title: str,
        subtitle: str | None = None,
        *,
        fill: str = PAPER,
        edge: str = LINE,
        title_color: str = INK,
        sub_color: str = MUTED,
        top_bar: str | None = None,
        left_bar: str | None = None,
        title_size: float = 18.0,
        sub_size: float = 14.2,
        radius: float = 8,
        lw: float = 1.6,
        zorder: int = 3,
    ):
        patch = FancyBboxPatch((x, y), w, h, boxstyle=f"round,pad=0,rounding_size={radius}")
        patch.set(facecolor=fill, edgecolor=edge, linewidth=self.pt(lw), zorder=zorder)
        self.ax.add_patch(patch)
        if top_bar:
            bar = FancyBboxPatch((x + 1, y + 1), w - 2, 5.5, boxstyle=f"round,pad=0,rounding_size=2")
            bar.set(facecolor=top_bar, edgecolor="none", zorder=zorder + 1)
            self.ax.add_patch(bar)
        if left_bar:
            bar = Rectangle((x + 1, y + 6), 5, h - 12, facecolor=left_bar, edgecolor="none", zorder=zorder + 1)
            self.ax.add_patch(bar)

        bounds = (x + 8, y + 4, x + w - 8, y + h - 4)
        cx = x + w / 2
        if not subtitle:
            self.text(cx, y + h / 2, title, title_size, color=title_color, weight="bold", align="center", header=True, within=bounds, zorder=zorder + 2)
        else:
            offset = 2.5 if top_bar else 0
            cy = y + offset + (h - offset) / 2
            gap = 13.5 if h < 74 else 15.5
            self.text(cx, cy - gap + 2, title, title_size, color=title_color, weight="bold", align="center", header=True, within=bounds, zorder=zorder + 2)
            self.text(cx, cy + gap, subtitle, sub_size, color=sub_color, align="center", within=bounds, zorder=zorder + 2)

    def pill(
        self,
        cx: float,
        cy: float,
        w: float,
        h: float,
        label: str,
        *,
        fill: str = PAPER,
        edge: str = LINE,
        color: str = INK,
        size: float = 15.0,
        bold: bool = True,
        zorder: int = 5,
    ):
        patch = FancyBboxPatch((cx - w / 2, cy - h / 2), w, h, boxstyle=f"round,pad=0,rounding_size={h / 2}")
        patch.set(facecolor=fill, edgecolor=edge, linewidth=self.pt(1.3), zorder=zorder)
        self.ax.add_patch(patch)
        self.text(
            cx, cy, label, size,
            color=color,
            weight="bold" if bold else "normal",
            align="center",
            header=bold,
            within=(cx - w / 2 + 4, cy - h / 2 + 1, cx + w / 2 - 4, cy + h / 2 - 1),
            zorder=zorder + 1,
        )

    def cylinder(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        title: str,
        subtitle: str,
        *,
        fill: str = STORE_BG,
        edge: str = STORE_EDGE,
        title_color: str = INK,
        ry: float = 10.5,
        zorder: int = 3,
    ):
        body_y = y + ry
        body_h = h - 2 * ry
        self.ax.add_patch(Rectangle((x, body_y), w, body_h, facecolor=fill, edgecolor="none", zorder=zorder))
        self.ax.add_patch(Ellipse((x + w / 2, y + h - ry), w, 2 * ry, facecolor=fill, edgecolor="none", zorder=zorder))
        self.ax.add_patch(
            Arc((x + w / 2, y + h - ry), w, 2 * ry, angle=0, theta1=0, theta2=180, color=edge, linewidth=self.pt(1.7), zorder=zorder + 1)
        )
        self.ax.plot((x, x), (body_y, y + h - ry), color=edge, linewidth=self.pt(1.7), zorder=zorder + 1)
        self.ax.plot((x + w, x + w), (body_y, y + h - ry), color=edge, linewidth=self.pt(1.7), zorder=zorder + 1)
        self.ax.add_patch(
            Ellipse((x + w / 2, body_y), w, 2 * ry, facecolor=PAPER, edgecolor=edge, linewidth=self.pt(1.7), zorder=zorder + 2)
        )
        inner_cy = y + 2 * ry + (h - 3 * ry) / 2
        bounds = (x + 8, y + 2 * ry, x + w - 8, y + h - 4)
        self.text(x + w / 2, inner_cy - 12, title, 17.5, color=title_color, weight="bold", align="center", header=True, within=bounds, zorder=zorder + 3)
        self.text(x + w / 2, inner_cy + 14, subtitle, 13.8, color=MUTED, align="center", within=bounds, zorder=zorder + 3)

    def diamond(
        self,
        cx: float,
        cy: float,
        rx: float,
        ry: float,
        lines: list[str],
        *,
        fill: str = RBAC_BG,
        edge: str = RBAC_EDGE,
        size: float = 15.8,
    ):
        pts = ((cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy))
        self.ax.add_patch(Polygon(pts, facecolor=fill, edgecolor=edge, linewidth=self.pt(1.7), zorder=3))
        gap = 21
        start_y = cy - (len(lines) - 1) * gap / 2
        for i, line in enumerate(lines):
            self.text(cx, start_y + i * gap, line, size, color=RBAC_INK, weight="bold", align="center", header=True, zorder=5)

    def arrow(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        *,
        color: str = LINE,
        dashed: bool = False,
        both: bool = False,
        lw: float = 1.7,
        zorder: int = 4,
    ):
        style = "<|-|>" if both else "-|>"
        self.ax.add_patch(
            FancyArrowPatch(
                (x1, y1),
                (x2, y2),
                arrowstyle=style,
                color=color,
                linestyle=(0, (4, 3)) if dashed else "solid",
                mutation_scale=self.pt(14),
                linewidth=self.pt(lw),
                shrinkA=0,
                shrinkB=0,
                zorder=zorder,
            )
        )

    def route(
        self,
        pts: list[tuple[float, float]],
        *,
        color: str = LINE,
        dashed: bool = False,
        lw: float = 1.7,
        zorder: int = 4,
    ):
        if len(pts) > 2:
            self.ax.plot(
                *zip(*pts[:-1]),
                color=color,
                linestyle=(0, (4, 3)) if dashed else "solid",
                linewidth=self.pt(lw),
                zorder=zorder,
            )
        self.arrow(*pts[-2], *pts[-1], color=color, dashed=dashed, lw=lw, zorder=zorder)

    def save(self, basename: str):
        self.figure.canvas.draw()
        renderer = self.figure.canvas.get_renderer()
        for text, bounds in self.inside:
            x0, y0 = self.ax.transData.transform(bounds[:2])
            x1, y1 = self.ax.transData.transform(bounds[2:])
            observed = text.get_window_extent(renderer)
            if observed.x0 < x0 - 1 or observed.x1 > x1 + 1 or observed.y0 < y1 - 1 or observed.y1 > y0 + 1:
                raise ValueError(f"Label overflow in {basename}: {text.get_text()!r}")
        for ext in ("pdf", "svg", "png"):
            self.figure.savefig(OUTPUT / f"{basename}.{ext}", dpi=300)
        plt.close(self.figure)


def render_system_architecture():
    d = CleanAcademicDiagram(1280, 690)

    # ==================== LAYER 1: APPLICATION & MULTI-AGENT ====================
    d.zone(28, 22, 1224, 146, "应用与多智能体协同层", fill=ZONE_BG, edge=DASH, title_color=INK)

    d.card(
        50, 64, 344, 82,
        "Web 运维工作台",
        "3D 产线监控 · 趋势回放 · 权限与审计",
        fill=PAPER, edge=RBAC_EDGE, title_color=INK, top_bar=RBAC_EDGE,
    )

    # Multi-agent container
    d.zone(468, 52, 762, 102, "多智能体协同（AI Agent）", fill=PAPER, edge=LINE, dashed=False, lw=1.4, radius=8, subtitle="按任务委派受限角色")
    for x, title, sub in (
        (488, "主控调度", "意图路由与汇总"),
        (736, "数据智能体", "actor:data · 采样分析"),
        (984, "运维智能体", "actor:maint · 规程检索"),
    ):
        d.card(x, 90, 228, 54, title, sub, fill=ZONE_BG, edge=DASH, title_size=16.0, sub_size=13.2, lw=1.2, radius=6)

    d.arrow(394, 105, 468, 105, color=LINE)
    d.text(431, 90, "SSE", 13.8, color=MUTED, align="center")

    # Layer 1 -> Layer 2 straight vertical arrows
    d.arrow(222, 146, 222, 214, color=LINE)
    d.text(236, 189, "① 用户请求 (JWT)", 14.8, color=INK, halo=True)
    d.arrow(850, 154, 850, 214, color=LINE)
    d.text(864, 189, "② 工具调用 (委派凭据)", 14.8, color=INK, halo=True)

    # ==================== LAYER 2: CORE GATEWAY ====================
    d.zone(28, 214, 1224, 216, "核心业务与安全访问网关（Go）", fill=PAPER, edge=LINE, dashed=False, lw=1.9, subtitle="统一身份认证与权限版本校验")

    # Left: RBAC Module
    d.zone(50, 256, 456, 154, "RBAC 权限管理模块", fill=RBAC_BG, edge=RBAC_EDGE, title_color=RBAC_INK, dashed=False, lw=1.6, subtitle="管理端与业务逻辑")
    d.pill(118, 322, 94, 38, "用户", fill=PAPER, edge=RBAC_EDGE, color=RBAC_INK, size=15.5)
    d.arrow(165, 322, 206, 322, color=RBAC_EDGE)
    d.pill(258, 322, 104, 38, "分层角色", fill=PAPER, edge=RBAC_EDGE, color=RBAC_INK, size=15.5)
    d.arrow(310, 322, 350, 322, color=RBAC_EDGE)
    d.pill(418, 322, 136, 38, "设备范围", fill=PAPER, edge=RBAC_EDGE, color=RBAC_INK, size=15.5)
    d.text(278, 376, "逐设备合并权限 → 派生能力属性集 S 与版本 rev", 14.5, color=RBAC_INK, align="center")

    # Center horizontal arrow: RBAC -> Crypto Gateway
    d.arrow(506, 333, 594, 333, color=RBAC_EDGE, lw=2.0)
    d.text(550, 314, "③ 属性集 S", 14.8, color=RBAC_INK, weight="bold", align="center", header=True)

    # Right: Crypto Gateway Module
    d.zone(594, 256, 636, 154, "格 CP-ABE 混合加密网关", fill=CRYPTO_BG, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, dashed=False, lw=1.6, subtitle="数据端安全链路")
    d.card(
        614, 300, 290, 90,
        "写入 · 按天密钥管理",
        "按设备×天封装 DEK · 单条 AES-GCM",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.8, sub_size=13.5,
    )
    d.card(
        920, 300, 290, 90,
        "查询 · 授权逐段解密",
        "格 CP-ABE 解封 DEK · 验签返回明文",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.8, sub_size=13.5,
    )

    # ==================== LAYER 3: THREE ALIGNED BOTTOM DOMAINS ====================
    # Left: RBAC & Audit Storage
    d.zone(28, 486, 352, 182, "权限与审计存储", fill=ZONE_BG, edge=DASH, title_color=INK)
    d.cylinder(48, 536, 148, 112, "PostgreSQL", "角色 · 审计台账", fill=RBAC_BG, edge=RBAC_EDGE, title_color=RBAC_INK)
    d.cylinder(212, 536, 148, 112, "Redis", "会话 · 加密缓存", fill=RBAC_BG, edge=RBAC_EDGE, title_color=RBAC_INK)

    # Center: Lattice Crypto Service
    d.zone(404, 486, 472, 182, "格密码隔离服务（RCR-CP-ABE）", fill=CRYPTO_BG, edge=CRYPTO_EDGE, title_color=CRYPTO_INK)
    d.card(
        424, 538, 198, 108,
        "密钥签发端 (TA)",
        "独占 msk · 签发属性私钥",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.5, sub_size=13.4,
    )
    d.arrow(622, 592, 658, 592, color=CRYPTO_EDGE, dashed=True)
    d.text(640, 574, "私钥", 13.0, color=CRYPTO_INK, align="center")
    d.card(
        658, 538, 198, 108,
        "在线加解密端",
        "仅持 pk · 封装 / 解封 DEK",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.5, sub_size=13.4,
    )

    # Right: Encrypted Data Storage
    d.zone(900, 486, 352, 182, "密文数据存储", fill=ZONE_BG, edge=DASH, title_color=INK)
    d.cylinder(920, 536, 148, 112, "MongoDB", "段头 · 采样密文", fill=STORE_BG, edge=STORE_EDGE, title_color=STORE_INK)
    d.cylinder(1084, 536, 148, 112, "MinIO", "分级加密规程", fill=STORE_BG, edge=STORE_EDGE, title_color=STORE_INK)

    # Layer 2 -> Layer 3 straight zero-crossing vertical arrows
    d.arrow(204, 430, 204, 486, color=RBAC_EDGE)
    d.text(216, 458, "④ 权限与审计", 14.5, color=RBAC_INK, halo=True)

    d.arrow(468, 430, 468, 486, color=CRYPTO_EDGE)
    d.text(480, 458, "⑤ 签发私钥", 14.5, color=CRYPTO_INK, halo=True)

    d.arrow(757, 430, 757, 486, color=CRYPTO_EDGE)
    d.text(769, 458, "⑥ 封装 / 解封 DEK", 14.5, color=CRYPTO_INK, halo=True)

    d.arrow(1076, 430, 1076, 486, color=STORE_EDGE)
    d.text(1088, 458, "⑦ 密文读写", 14.5, color=STORE_INK, halo=True)

    d.save("system-architecture")


def render_hybrid_encryption_flow():
    d = CleanAcademicDiagram(1280, 684)

    # ==================== TOP BAND: WRITE PIPELINE ====================
    d.zone(28, 20, 1224, 210, "(a) 实时采样加密写入（按设备 × 自然日分段）", fill=CRYPTO_BG, edge=CRYPTO_EDGE, title_color=CRYPTO_INK)

    # Row 1: Sampling -> Decision -> Direct Reuse -> AES-GCM
    d.card(
        52, 66, 186, 74,
        "① 实时采样到达",
        "每 10 分钟上报明文",
        fill=PAPER, edge=LINE, title_size=16.8, sub_size=13.5, radius=16,
    )
    d.arrow(238, 103, 270, 103, color=LINE)

    d.diamond(366, 103, 96, 42, ["今日已有", "活动密钥段？"], fill=RBAC_BG, edge=RBAC_EDGE, size=15.0)

    # YES path: straight horizontal across top
    d.arrow(462, 103, 892, 103, color=CRYPTO_EDGE, lw=1.9)
    d.text(677, 86, "是 · 直接复用当日 DEK", 14.8, color=CRYPTO_INK, weight="bold", align="center", header=True)

    # NO path: clean drop to new daily segment box, then feed DEK up-right into AES-GCM
    d.route([(366, 145), (366, 184), (514, 184)], color=CRYPTO_EDGE, lw=1.8)
    d.text(440, 168, "否（跨天/重启）", 13.8, color=CRYPTO_INK, align="center")

    d.card(
        514, 150, 290, 66,
        "② 新建按天密钥段",
        "生成 DEK → 格 CP-ABE 封装段头",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.5, sub_size=13.5,
    )
    d.route([(804, 184), (848, 184), (848, 122), (892, 122)], color=CRYPTO_EDGE, lw=1.7)
    d.text(848, 164, "DEK", 13.5, color=CRYPTO_INK, align="center", halo=True)

    d.card(
        892, 62, 336, 82,
        "③ 单条采样 AES-GCM 加密",
        "使用当日 DEK 与独立 Nonce 实时加密",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.8, sub_size=13.5,
    )

    # ==================== MIDDLE BAND: SHARED MONGODB STORAGE ====================
    d.zone(28, 266, 1224, 130, "共享密文存储（MongoDB）", fill=ZONE_BG, edge=DASH, title_color=INK)

    # Left highlight callout
    d.card(
        52, 312, 396, 66,
        "按天分段设计核心收益",
        "单日仅封装 1 次 CP-ABE，查全天仅解封 1 次",
        fill=PAPER, edge=DASH, title_color=INK, sub_color=CRYPTO_INK, left_bar=CRYPTO_EDGE, title_size=16.0, sub_size=13.5, lw=1.3,
    )

    # Two storage cylinders aligned directly under Step ② (cx=659) and Step ③ (cx=1060)
    d.cylinder(
        514, 292, 290, 90,
        "密钥段头（1 份/天）",
        "CP-ABE 密文头 + 访问策略",
        fill=CRYPTO_BG, edge=CRYPTO_EDGE, title_color=CRYPTO_INK,
    )
    d.ax.plot((804, 916), (337, 337), color=DASH, linestyle=(0, (4, 3)), linewidth=d.pt(1.8), zorder=3)
    d.pill(860, 337, 76, 30, "1 : N", fill=PAPER, edge=CRYPTO_EDGE, color=CRYPTO_INK, size=14.8)
    d.text(860, 363, "seg_id 关联", 13.0, color=MUTED, align="center")

    d.cylinder(
        916, 292, 288, 90,
        "采样密文（N 条/天）",
        "单条 AES-GCM 密文与独立 Nonce",
        fill=STORE_BG, edge=STORE_EDGE, title_color=STORE_INK,
    )

    # Straight Write Arrows (Top -> Middle)
    d.arrow(659, 216, 659, 292, color=CRYPTO_EDGE, lw=1.9)
    d.text(674, 248, "写段头", 14.2, color=CRYPTO_INK, halo=True)

    d.arrow(1060, 144, 1060, 292, color=STORE_EDGE, lw=1.9)
    d.text(1075, 248, "写密文", 14.2, color=STORE_INK, halo=True)

    # ==================== BOTTOM BAND: AUTHORIZED READ PIPELINE ====================
    d.zone(28, 434, 1224, 160, "(b) 授权数据查询与逐段解密", fill=RBAC_BG, edge=RBAC_EDGE, title_color=RBAC_INK)

    d.card(
        52, 486, 186, 82,
        "① 发起查询",
        "人工或 AI 查询时段",
        fill=PAPER, edge=LINE, title_size=16.8, sub_size=13.5, radius=16,
    )
    d.arrow(238, 527, 270, 527, color=RBAC_EDGE)

    d.card(
        270, 486, 212, 82,
        "② RBAC 权限解析",
        "合并范围 → 属性集 S",
        fill=PAPER, edge=RBAC_EDGE, title_color=RBAC_INK, title_size=16.5, sub_size=13.5,
    )
    d.arrow(482, 527, 514, 527, color=RBAC_EDGE)

    d.card(
        514, 486, 290, 82,
        "③ CP-ABE 解封 DEK",
        "每段仅解封 1 次 · 不符拒访",
        fill=PAPER, edge=CRYPTO_EDGE, title_color=CRYPTO_INK, title_size=16.5, sub_size=13.5,
    )
    d.arrow(804, 527, 916, 527, color=CRYPTO_EDGE, lw=1.9)
    d.text(860, 510, "还原 DEK", 14.0, color=CRYPTO_INK, weight="bold", align="center", header=True)

    d.card(
        916, 486, 312, 82,
        "④ AES-GCM 批量解密",
        "验签解密后清零 DEK → 返回明文",
        fill=PAPER, edge=STORE_EDGE, title_color=STORE_INK, title_size=16.5, sub_size=13.5,
    )

    # Straight Read Arrows (Middle -> Bottom)
    d.arrow(659, 382, 659, 486, color=CRYPTO_EDGE, lw=1.9)
    d.text(674, 415, "读段头", 14.2, color=CRYPTO_INK, halo=True)

    d.arrow(1060, 382, 1060, 486, color=STORE_EDGE, lw=1.9)
    d.text(1075, 415, "读密文", 14.2, color=STORE_INK, halo=True)

    # ==================== SLEEK 1-LINE POLICY STRIP ====================
    d.card(28, 612, 1224, 50, "", fill=PAPER, edge=DASH, left_bar=RBAC_EDGE, radius=6, lw=1.3)
    d.text(50, 637, "策略示例（RHF-01）：", 15.8, color=RBAC_INK, weight="bold", header=True)
    d.text(
        228, 637,
        r"$P_{\mathrm{RHF\text{-}01}} = (\mathrm{actor:human}\;\mathbf{OR}\;\mathrm{actor:data})\;\mathbf{AND}\;\mathrm{cap:telemetry.read@dev:RHF\text{-}01}$",
        18.2, color=INK, math=True, within=(220, 618, 1238, 656),
    )

    d.save("hybrid-encryption-flow")


if __name__ == "__main__":
    render_system_architecture()
    render_hybrid_encryption_flow()
