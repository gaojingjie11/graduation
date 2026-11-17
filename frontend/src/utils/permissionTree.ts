/**
 * 权限树通用工具
 *
 * 角色权限在后端按两个维度存储：codes（权限点标识）+ centers（中心 id）。
 * 而"查看/编辑角色权限"页面用三级树（中心 → 模块 → 权限点）展示，
 * 因此回显时需要把 codes/centers 反查成树节点。本文件提供该反查纯函数，
 * 供使用同一套 codes/centers 模型的页面复用。
 */

/**
 * 菜单权限回显：根据角色已有的 codes（权限点标识）与 centers（中心 id），
 * 在三级权限树（中心 → 模块 → 权限点）中反查需要回显勾选的节点。
 *
 * 规则（与 codes/centers 存储模型对应）：
 * - 角色既有权限点又有中心：
 *   每个 code 在树中反查权限点叶子；每个 center 若对应"光杆中心"（没有子模块）则勾选中心节点本身；
 * - 角色只有中心、没有权限点：直接勾选对应中心节点。
 *
 * 返回的节点统一带 center 字段（所属中心 id），编辑模式下保存时用它反推中心列表。
 *
 * @param treeData 权限树数据（getAllMenuData 转换后的结构：中心 → 模块 → 权限点）
 * @param codes    角色已拥有的权限点 code 列表
 * @param centers  角色已拥有的中心 id 列表
 * @returns 回显节点数组
 */
export function buildMenuCheckedNodes(treeData: any[], codes: any[] = [], centers: any[] = []): any[] {
    const result: any[] = [];
    const hasCodes = codes.length > 0;
    const hasCenters = centers.length > 0;

    if (hasCodes && hasCenters) {
        codes.forEach((code) => {
            treeData.forEach((center) => {
                if (center.children) {
                    center.children.forEach((module: any) => {
                        module.children?.forEach((leaf: any) => {
                            if (leaf.code == code) {
                                result.push({
                                    value: leaf.value,
                                    label: leaf.label,
                                    code: leaf.code,
                                    center: leaf.center,
                                });
                            }
                        });
                    });
                } else {
                    centers.forEach((centerId) => {
                        if (center.value == centerId) {
                            result.push({
                                value: center.value,
                                label: center.label,
                                code: center.code,
                                center: center.center,
                            });
                        }
                    });
                }
            });
        });
    } else if (!hasCodes && hasCenters) {
        centers.forEach((centerId) => {
            treeData.forEach((center) => {
                if (center.value == centerId) {
                    result.push({
                        value: center.value,
                        label: center.label,
                        code: center.code,
                        center: center.center,
                    });
                }
            });
        });
    }
    return result;
}

