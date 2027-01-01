import { GameRuleError } from './errors.ts'
import { randomInt, type Rng } from './random.ts'

export interface WordPair {
  readonly id: string
  readonly words: readonly [string, string]
}

/**
 * 词库：每一对都是两个相关但不同的常见词。
 * 每局随机决定哪一个是平民词、哪一个是卧底词，所以这里不区分顺序。
 */
export const WORD_PAIRS: readonly WordPair[] = [
  { id: 'w001', words: ['牛奶', '豆浆'] },
  { id: 'w002', words: ['可乐', '雪碧'] },
  { id: 'w003', words: ['咖啡', '奶茶'] },
  { id: 'w004', words: ['火锅', '麻辣烫'] },
  { id: 'w005', words: ['包子', '馒头'] },
  { id: 'w006', words: ['饺子', '馄饨'] },
  { id: 'w007', words: ['面条', '米粉'] },
  { id: 'w008', words: ['蛋糕', '面包'] },
  { id: 'w009', words: ['薯条', '薯片'] },
  { id: 'w010', words: ['冰淇淋', '雪糕'] },
  { id: 'w011', words: ['巧克力', '糖果'] },
  { id: 'w012', words: ['西瓜', '哈密瓜'] },
  { id: 'w013', words: ['草莓', '樱桃'] },
  { id: 'w014', words: ['橘子', '橙子'] },
  { id: 'w015', words: ['香蕉', '菠萝'] },
  { id: 'w016', words: ['酸奶', '布丁'] },
  { id: 'w017', words: ['粥', '汤'] },
  { id: 'w018', words: ['米饭', '炒饭'] },
  { id: 'w019', words: ['汉堡', '三明治'] },
  { id: 'w020', words: ['披萨', '馅饼'] },
  { id: 'w021', words: ['烤鸭', '烧鸡'] },
  { id: 'w022', words: ['香肠', '火腿'] },
  { id: 'w023', words: ['爆米花', '瓜子'] },
  { id: 'w024', words: ['泡面', '挂面'] },
  { id: 'w025', words: ['豆腐', '豆干'] },
  { id: 'w026', words: ['花生', '核桃'] },
  { id: 'w027', words: ['苹果', '梨'] },
  { id: 'w028', words: ['葡萄', '蓝莓'] },
  { id: 'w029', words: ['柠檬', '柚子'] },
  { id: 'w030', words: ['蜂蜜', '果酱'] },
  { id: 'w031', words: ['醋', '酱油'] },
  { id: 'w032', words: ['盐', '糖'] },
  { id: 'w033', words: ['番茄酱', '辣椒酱'] },
  { id: 'w034', words: ['芥末', '胡椒'] },
  { id: 'w035', words: ['土豆', '红薯'] },
  { id: 'w036', words: ['海带', '紫菜'] },
  { id: 'w037', words: ['牙刷', '梳子'] },
  { id: 'w038', words: ['牙膏', '洗面奶'] },
  { id: 'w039', words: ['毛巾', '浴巾'] },
  { id: 'w040', words: ['肥皂', '洗发水'] },
  { id: 'w041', words: ['拖鞋', '凉鞋'] },
  { id: 'w042', words: ['运动鞋', '皮鞋'] },
  { id: 'w043', words: ['雨伞', '雨衣'] },
  { id: 'w044', words: ['眼镜', '墨镜'] },
  { id: 'w045', words: ['手表', '手环'] },
  { id: 'w046', words: ['钱包', '背包'] },
  { id: 'w047', words: ['钥匙', '锁'] },
  { id: 'w048', words: ['镜子', '窗户'] },
  { id: 'w049', words: ['枕头', '抱枕'] },
  { id: 'w050', words: ['被子', '毯子'] },
  { id: 'w051', words: ['蚊香', '花露水'] },
  { id: 'w052', words: ['空调', '电风扇'] },
  { id: 'w053', words: ['冰箱', '烤箱'] },
  { id: 'w054', words: ['洗衣机', '洗碗机'] },
  { id: 'w055', words: ['微波炉', '电磁炉'] },
  { id: 'w056', words: ['电饭煲', '高压锅'] },
  { id: 'w057', words: ['吹风机', '吸尘器'] },
  { id: 'w058', words: ['台灯', '手电筒'] },
  { id: 'w059', words: ['充电宝', '充电器'] },
  { id: 'w060', words: ['耳机', '音箱'] },
  { id: 'w061', words: ['键盘', '鼠标'] },
  { id: 'w062', words: ['手机', '平板'] },
  { id: 'w063', words: ['相机', '摄像机'] },
  { id: 'w064', words: ['电视', '投影仪'] },
  { id: 'w065', words: ['扫把', '拖把'] },
  { id: 'w066', words: ['剪刀', '美工刀'] },
  { id: 'w067', words: ['铅笔', '钢笔'] },
  { id: 'w068', words: ['橡皮', '涂改液'] },
  { id: 'w069', words: ['书包', '行李箱'] },
  { id: 'w070', words: ['报纸', '杂志'] },
  { id: 'w071', words: ['字典', '地图'] },
  { id: 'w072', words: ['口罩', '围巾'] },
  { id: 'w073', words: ['手套', '袜子'] },
  { id: 'w074', words: ['帽子', '头盔'] },
  { id: 'w075', words: ['戒指', '项链'] },
  { id: 'w076', words: ['篮球', '足球'] },
  { id: 'w077', words: ['羽毛球', '乒乓球'] },
  { id: 'w078', words: ['钢琴', '电子琴'] },
  { id: 'w079', words: ['吉他', '尤克里里'] },
  { id: 'w080', words: ['小提琴', '大提琴'] },
  { id: 'w081', words: ['麻雀', '燕子'] },
  { id: 'w082', words: ['鸽子', '喜鹊'] },
  { id: 'w083', words: ['蝴蝶', '蜜蜂'] },
  { id: 'w084', words: ['蜻蜓', '螳螂'] },
  { id: 'w085', words: ['青蛙', '蜥蜴'] },
  { id: 'w086', words: ['乌龟', '蜗牛'] },
  { id: 'w087', words: ['螃蟹', '龙虾'] },
  { id: 'w088', words: ['企鹅', '北极熊'] },
  { id: 'w089', words: ['袋鼠', '考拉'] },
  { id: 'w090', words: ['熊猫', '浣熊'] },
  { id: 'w091', words: ['狮子', '老虎'] },
  { id: 'w092', words: ['兔子', '仓鼠'] },
  { id: 'w093', words: ['松鼠', '刺猬'] },
  { id: 'w094', words: ['骆驼', '羊驼'] },
  { id: 'w095', words: ['海豚', '鲸鱼'] },
  { id: 'w096', words: ['地铁', '公交'] },
  { id: 'w097', words: ['高铁', '飞机'] },
  { id: 'w098', words: ['自行车', '电动车'] },
  { id: 'w099', words: ['轮船', '快艇'] },
  { id: 'w100', words: ['医院', '药店'] },
  { id: 'w101', words: ['学校', '图书馆'] },
  { id: 'w102', words: ['超市', '菜市场'] },
  { id: 'w103', words: ['电影院', '剧院'] },
  { id: 'w104', words: ['博物馆', '美术馆'] },
  { id: 'w105', words: ['机场', '火车站'] },
  { id: 'w106', words: ['沙漠', '草原'] },
  { id: 'w107', words: ['瀑布', '喷泉'] },
  { id: 'w108', words: ['彩虹', '极光'] },
  { id: 'w109', words: ['台风', '龙卷风'] },
  { id: 'w110', words: ['微信', 'QQ'] },
  { id: 'w111', words: ['抖音', '快手'] },
  { id: 'w112', words: ['淘宝', '京东'] },
  { id: 'w113', words: ['蜘蛛侠', '蝙蝠侠'] },
  { id: 'w114', words: ['孙悟空', '哪吒'] },
  { id: 'w115', words: ['医生', '护士'] },
  { id: 'w116', words: ['老师', '教授'] },
  { id: 'w117', words: ['警察', '保安'] },
  { id: 'w118', words: ['演员', '导演'] },
  { id: 'w119', words: ['快递员', '外卖员'] },
  { id: 'w120', words: ['程序员', '设计师'] },
]

export interface SelectedWordPair {
  readonly pair: WordPair
  readonly civilianWord: string
  readonly undercoverWord: string
}

/** 校验词库：ID 唯一、每对恰好两个不同的非空词、任意两对不能是同一个词对。 */
export function validateWordPairs(pairs: readonly WordPair[]): void {
  if (pairs.length === 0) {
    throw new GameRuleError('INVALID_WORD_PAIRS', '词库不能为空')
  }
  const ids = new Set<string>()
  const unorderedPairs = new Set<string>()
  for (const pair of pairs) {
    if (!pair.id.trim()) {
      throw new GameRuleError('INVALID_WORD_PAIRS', '词对的 ID 不能为空')
    }
    if (ids.has(pair.id)) {
      throw new GameRuleError('INVALID_WORD_PAIRS', `词对 ID 重复：${pair.id}`)
    }
    ids.add(pair.id)

    const [first, second] = pair.words
    if (!first.trim() || !second.trim()) {
      throw new GameRuleError('INVALID_WORD_PAIRS', `词对 ${pair.id} 的两个词都不能为空`)
    }
    if (first.trim() === second.trim()) {
      throw new GameRuleError('INVALID_WORD_PAIRS', `词对 ${pair.id} 的两个词不能相同`)
    }
    const signature = [first.trim(), second.trim()].sort().join('\u0000')
    if (unorderedPairs.has(signature)) {
      throw new GameRuleError('INVALID_WORD_PAIRS', `词对 ${pair.id} 与词库中的另一个词对重复`)
    }
    unorderedPairs.add(signature)
  }
}

/**
 * 随机抽一对词，并随机决定哪一个是平民词。
 * 优先避开 excludeIds；如果排除后没有可选词对，就退回完整词库。
 */
export function pickWordPair(
  pairs: readonly WordPair[],
  rng: Rng,
  excludeIds: readonly string[] = [],
): SelectedWordPair {
  validateWordPairs(pairs)
  const excluded = new Set(excludeIds)
  const available = pairs.filter((pair) => !excluded.has(pair.id))
  const pool = available.length > 0 ? available : pairs
  const pair = pool[randomInt(rng, pool.length)]
  const civilianFirst = randomInt(rng, 2) === 0
  return {
    pair,
    civilianWord: civilianFirst ? pair.words[0] : pair.words[1],
    undercoverWord: civilianFirst ? pair.words[1] : pair.words[0],
  }
}
