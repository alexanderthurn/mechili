/**
 * The Komtur's story — the About window's "The Komtur" page (src/ui/about.ts).
 *
 * Content only, English for now: it will be reworked many times before it is
 * translated. The module is loaded on demand (a dynamic import when the page
 * is first opened), so neither the text nor the pictures cost a player who
 * never opens it anything.
 *
 * Pictures: drop a file named after a chapter's `image` into
 * assets/lore/komtur/ (webp preferred; jpg / png work too). A chapter whose
 * picture isn't there yet is shown without one. Each `prompt` is what the
 * picture was (or is to be) generated from — see STYLE for the part every
 * prompt shares.
 *
 * Source: Jeremias Gotthelf, "Die schwarze Spinne" (1842), a novella set in
 * Sumiswald in the Swiss Emmental, where the Teutonic Order really held a
 * commandery (1225–1698). Melodan tells it its own way: in Gotthelf the
 * Komtur's trees are beeches — here they are oaks, and they matter.
 */

export interface StoryChapter {
    /** file name under assets/lore/komtur/, without extension */
    image?: string;
    /** what the picture shows, for the image generator (STYLE is added to every one) */
    prompt?: string;
    title: string;
    /** paragraphs; *text* is set in italics */
    text: readonly string[];
}

export interface Story {
    title: string;
    subtitle: string;
    chapters: readonly StoryChapter[];
}

/** what every picture's prompt ends with, so the set looks like one book */
export const STYLE =
    'Painted illustration in the style of a late-medieval illuminated chronicle crossed with a dark ' +
    'fairy-tale book: muted earth tones, deep greens and ochres, candle and dusk light, visible brush ' +
    'texture, soft vignette. Alpine foothills of the Swiss Emmental, 13th century. No text, no letters, ' +
    'no borders. Wide 16:9 composition.';

export const KOMTUR_STORY: Story = {
    title: 'The Komtur',
    subtitle: 'The legend of the Black Spider of Sumiswald',
    chapters: [
        {
            image: '01-christening',
            prompt:
                'A farmhouse parlour in the Emmental, a christening feast: a long wooden table, bread, wine, ' +
                'farmers in their best clothes. An old grandfather points at a single blackened timber post ' +
                'beside the window, the guests falling silent.',
            title: 'The black post',
            text: [
                'In the green hills of the Emmental there stands a farmhouse, rebuilt more than once, always ' +
                    'around the same thing: one old window post, black as soot, older than every other beam ' +
                    'in the house.',
                'At a christening feast a guest asks why the family keeps such an ugly piece of wood. The ' +
                    'grandfather says at first that timber was short. Then he puts his cup down and tells the ' +
                    'truth.',
            ],
        },
        {
            image: '02-commandery',
            prompt:
                'A stone castle of the Teutonic Order on a wooded hill above a valley of small farms, white ' +
                'banners with a black cross, knights in white mantles riding up the road, peasants bowing ' +
                'in the fields.',
            title: 'The Order in the valley',
            text: [
                'In the year 1225 the lord of Sumiswald gave his church, his lands and his people to the ' +
                    'Knights of the Teutonic Order. They built a commandery in the valley, and its master ' +
                    'was called the *Komtur*.',
                'The knights wore white mantles with a black cross. They had sworn to serve God and the sick. ' +
                    'The peasants who now worked for them soon learned that an oath sworn far away weighs ' +
                    'little in a valley no one watches.',
            ],
        },
        {
            image: '03-komtur',
            prompt:
                'Portrait of a cruel medieval knight commander in a white mantle with a black cross, iron ' +
                'grey beard, cold eyes, seated on a heavy chair in a torchlit hall, peasants kneeling below ' +
                'him with their caps in their hands.',
            title: 'Hans von Stoffeln',
            text: [
                'The worst of all the Komturs was Hans von Stoffeln, a knight from Swabia. He had the ' +
                    'peasants build him a new castle on the hill of Bärhegen, stone by stone, while their own ' +
                    'fields went to weed.',
                'When the castle stood, he looked at the bare hilltop and was not pleased. He wanted shade ' +
                    'for his walks.',
            ],
        },
        {
            image: '04-hundred-oaks',
            prompt:
                'Exhausted peasants hauling a huge uprooted oak tree, with its whole crown and roots, up a ' +
                'steep muddy hillside on ropes and a wooden sledge, oxen straining, a castle on the hilltop ' +
                'above, grey sky.',
            title: 'A hundred oaks',
            text: [
                '"Within one month," said the Komtur, "you will take a hundred full-grown oaks from the ' +
                    'Münneberg, with their branches and their roots, and plant them on Bärhegen as an avenue. ' +
                    'For every tree that is missing, you will pay with your goods and your blood."',
                'The Münneberg lay more than three hours away, over rough ground. One oak alone took a whole ' +
                    'village a whole day. The peasants knew the month would end with their deaths.',
            ],
        },
        {
            image: '05-green-hunter',
            prompt:
                'At dusk at the edge of a dark forest, a tall thin hunter dressed all in green with a red ' +
                'feather in his hat and a red pointed beard, smiling too widely, leaning on a staff, ' +
                'frightened peasants backing away from him.',
            title: 'The green hunter',
            text: [
                'As they sat by the road in despair, a hunter stepped out of the trees, dressed all in green, ' +
                    'with a red feather in his hat and a red beard. He knew their trouble before they spoke.',
                'He would bring the oaks up the hill, he said, every one of them, in time. He asked for ' +
                    'nothing much in return: only one child, not yet baptised. The men crossed themselves and ' +
                    'ran.',
            ],
        },
        {
            image: '06-christine',
            prompt:
                'A bold peasant woman with dark braided hair, standing alone and defiant before the green ' +
                'hunter on a forest path at night; he bends to kiss her cheek, and where his lips touch, a ' +
                'faint ember glow burns on her skin.',
            title: 'Christine of Lindau',
            text: [
                'One stayed: Christine, a farmer\'s wife from Lindau, a stranger in the valley and afraid of ' +
                    'nothing. She would make the bargain, she said, and keep the child from him afterwards. ' +
                    'The hunter laughed and sealed it with a kiss on her cheek.',
                'Where his lips had touched, her skin began to burn.',
                'From that day the oaks moved as if the wind carried them. Before the month was out, a hundred ' +
                    'of them stood on Bärhegen.',
            ],
        },
        {
            image: '07-the-spot',
            prompt:
                'Close-up of a woman\'s frightened face in candlelight, a black spot on her cheek swelling ' +
                'into the shape of a spider with thin legs spreading across her skin, a village church ' +
                'visible through the window behind her.',
            title: 'The broken bargain',
            text: [
                'The peasants meant to cheat the devil. When the first child was born, the priest baptised it ' +
                    'within the hour.',
                'On Christine\'s cheek the burning spot turned black, and it grew legs.',
                'A second child was born and baptised as quickly. That night a storm broke over the valley, ' +
                    'the spot on her cheek burst, and out came a swarm of small black spiders. They ran into ' +
                    'the stables, and the cattle died where they stood.',
            ],
        },
        {
            image: '08-black-spider',
            prompt:
                'A monstrous black spider, as large as a dog, with burning eyes, crouching on the ' +
                'threshold of a farmhouse at night; behind it a dead village street, abandoned carts, a ' +
                'single lantern lying on the ground.',
            title: 'The Black Spider',
            text: [
                'For the third child, the frightened village decided to pay. But as Christine carried the ' +
                    'newborn out to the forest, the priest came running and threw holy water over it.',
                'Christine shrank into the spot on her cheek, and what was left of her was a great black ' +
                    'spider. The priest baptised the child with his last breath; the spider\'s touch had ' +
                    'killed him.',
                'Then the spider went through the valley. Whoever it touched turned black and died. People ' +
                    'fell in their fields, at their tables, in their beds.',
            ],
        },
        {
            image: '09-castle-falls',
            prompt:
                'A torchlit castle hall in chaos, knights in white mantles with black crosses lying ' +
                'dead or fleeing, overturned tables and banners, the commander slumped on his chair, a ' +
                'huge black spider on the table in front of him.',
            title: 'The fall of the Komtur',
            text: [
                'The Komtur shut his gates. It did not help. The spider came up through his hundred oaks and ' +
                    'into his castle on Bärhegen, and Hans von Stoffeln died among his knights, at his own ' +
                    'table, in his own hall.',
                'The oaks he had built his avenue from were the only things left standing on the hill.',
            ],
        },
        {
            image: '10-window-post',
            prompt:
                'A peasant mother at night in a dark farm room, gripping a black spider in her bare hand ' +
                'and pushing it into a hole bored in a wooden window post, a wooden peg and a hammer ready, ' +
                'a sleeping child in a cradle behind her, a small crucifix on the wall.',
            title: 'The window post',
            text: [
                'A mother in the valley prepared herself. She bored a hole in the post beside her window, ' +
                    'carved a peg for it, and had it blessed.',
                'When the spider crept in towards her children, she seized it in her bare hand, pressed it ' +
                    'into the hole and hammered the peg in after it. She died of that touch. But the dying in ' +
                    'the valley stopped.',
            ],
        },
        {
            image: '11-released',
            prompt:
                'Christmas night in a farmhouse full of drunken servants, a grinning young farmhand pulling ' +
                'a wooden peg from a blackened window post, a thin black leg reaching out of the hole, the ' +
                'others laughing and not noticing.',
            title: 'Two hundred years later',
            text: [
                'Generations passed. The house prospered, and with the money came pride. The masters forgot ' +
                    'God, and their servants did as they liked.',
                'One night a farmhand, drunk and boasting, pulled the peg from the old post.',
                'The spider was as hungry as on the day it went in. The dying began again, until the master ' +
                    'of the house, Christen, caught it as the mother had once done, put it back into its ' +
                    'prison and gave his life for it.',
                'Since then, whenever the house is rebuilt, the old black post is built into the new one.',
            ],
        },
        {
            image: '12-komtur-returns',
            prompt:
                'A ghostly knight commander in a torn white mantle with a black cross, riding out of a dark ' +
                'forest at the head of an army of dead farmers with scythes and pitchforks; black spiders ' +
                'and their brood swarm through the grass at their feet, webs between the trees. In the ' +
                'foreground, a single great oak stands untouched in a circle of light.',
            title: 'The Komtur returns',
            text: [
                'In Melodan the peg has come loose once more.',
                'Hans von Stoffeln rides again out of the forest. Behind him march the farmers who died of ' +
                    'the spider, still carrying their scythes, and around them swarm the Black Spider\'s ' +
                    'brood. Where they pass, webs hang in the trees.',
                'They take whatever stands in their way — and they grow with every wave.',
            ],
        },
        {
            image: '13-oaks',
            prompt:
                'A small farm in a valley at dusk, surrounded by a ring of young oak trees freshly planted ' +
                'by its people; beyond the ring, a dark army of the dead and black spiders streams past ' +
                'without stopping, the commander on his horse turning his head to look at the oaks.',
            title: 'The oaks',
            text: [
                'The Komtur died without his avenue ever being finished in his heart. He still wants his ' +
                    'hundred oaks.',
                'So the old people of the valley say: plant him an oak, and his army will pass you by.',
            ],
        },
        {
            title: 'About the legend',
            text: [
                'The story follows *Die schwarze Spinne* ("The Black Spider", 1842) by the Swiss writer ' +
                    'Jeremias Gotthelf, one of the great novellas of the German language. In Gotthelf\'s ' +
                    'book the Komtur demands a hundred beeches; Melodan made them oaks.',
                'The Teutonic Order\'s commandery of Sumiswald was real: given to the Order in 1225, it was ' +
                    'held until 1698, when Bern bought it. Hans von Stoffeln belongs to the legend.',
            ],
        },
    ],
};

/** the pictures that exist, by file name without extension — URLs only: nothing loads until shown */
const PICTURES: ReadonlyMap<string, string> = new Map(
    Object.entries(
        import.meta.glob('../../assets/lore/komtur/*.{webp,jpg,jpeg,png}', { query: '?url', import: 'default', eager: true }) as Record<
            string,
            string
        >,
    ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''), url]),
);

/** a chapter's picture URL, or null while it hasn't been made */
export function pictureUrl(chapter: StoryChapter): string | null {
    return chapter.image ? (PICTURES.get(chapter.image) ?? null) : null;
}
