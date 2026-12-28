// How hard each card is to earn, judged by hand and not by how many players
// have it: how often a chance comes along, how exact it has to be, and how
// much there is to lose on the way.
//   common     turns up by itself in a year or so of play
//   uncommon   takes a little luck or a small detour
//   rare       takes a plan, or a lot of history
//   epic       takes weeks of care or an exact sequence
//   legendary  takes years, or everything else first
export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

const cards = {
  common: `halloween pie jester fourth slot byte sticks gift reset half groundhog valentine plumber towel solstice tau infinity pirate ten eve
    midnight breakfast lunch split return both bridge alternate magnet weekdays rescue arrivals relay rematch solo dawn echo initials roman twister brief
    bookends double cliff curtain podium`,
  uncommon: `lucky slate mirror dot mondays hour witching wonder quick answer almost century
    tradition weekend workweek standing quarters month turn appointment unbroken boomerang paper sampler tour sandwich crescendo equal rotation reunion mixtape crowd
    alphabet abc vowels colour count sequel subtitle repeat palette vintage twilight void sandbox eclipse trade season knight
    goodbyes finale parallel newChapter overtake annual anyDay longWeekend clean twoPerfect victory nextDay opening catch journey`,
  rare: `leap year staircase lost wish curfew leet launch zero nines sunrise steps long metronome fade twice bells
    fortnight fridayNight flame round oldNew rally chairs punctuation palindrome breath missing dominoes
    thaw check compass potion contrast balance frontier novel karma wanted continue pets afterlife
    seven birthday yearbook photo newToy firstCredits survivor thirty encore hundred decade book collector wire steady chores
    straight juggler rabbits`,
  epic: `slice twelve dozen patience perfectYear hat keyring
    devoted matchmaker headliners chain mwf fiveActs thereBack golden guard trilogy clockwork epochs thirteen halfway`,
  legendary: `everyDate twins lifer moon institution abcShelf endings skeleton`,
};
export const rarity = new Map(RARITIES.flatMap(name => cards[name].trim().split(/\s+/).map(id => [id, name])));
