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
    bookends double cliff curtain podium
    petrol uGift uMask uTen uEveryone uThree uAsk uPlatforms uNamesake uVolley uOdd uFirst uHundred uRare
    rightNumber blackFriday snowDay heatwave sunday darkHours nightShift court pronouns timepiece vintage10 nineties twoSystems secondHome launchWeek
    vTen vHoneymoon vHalfYear sdPlus sdFifth sdHundred sdMiddle sdMole sdRabbits sdNatural sdClose dQuarters dDesk mStars mWater mArmy mSizes mGarden xPrologue xJump
    gamers leftovers forth southpaw sdLastFriday sdThirteen uFive mSpeed mRoads mRuins mSenses gTombs gMadness xExplode xMoney xTreasure`,
  uncommon: `lucky slate mirror dot mondays hour witching wonder quick answer almost century
    tradition weekend workweek standing quarters month turn appointment unbroken boomerang paper sampler tour sandwich crescendo equal rotation reunion mixtape crowd
    alphabet abc vowels colour count sequel subtitle repeat palette vintage twilight void sandbox eclipse trade season knight
    goodbyes finale parallel newChapter overtake annual anyDay longWeekend clean twoPerfect victory nextDay opening catch journey
    detective ancestors wastes lighthouse grandparents scrolls badDreams headshots shambling stopTheClock boneyard intel unscathed rings chainsaw finishFight
    uUnlucky uOwl uZero uEleven uExtremes uWeek uDates uReturn uTitleDrop uCrossover uShout uLongName uShortName uPlatinum uMetals uPayday uTenK uThousand uRarest uHours
    batSignal firstLight goldenHour graveyard moonday armistice farAway fromTheTop curtainCall currentYear onTheHour saysSo fromThePast
    zoo family anatomy metals forecast careers garage property armoury undead sportsDay bandCamp feelings menu
    launchDay dayAfter early cakeDay vintage20 threeDecades oldAndNew eighties sameBirthday
    threeSystems peaceTreaty bigSmall dusty twentyYears wirelessless upgrade newMachine sixSystems
    sevenMinutes bakers twentyFour fullTime balloons
    vFifty vWeekend vPair vRegulars sdTimes dFirstFoot dLetters dPrimeTime dCinderella dSchool dScaries dDate dThreeClocks dMeals dStranger
    mParty mChess mPhoto mCrime mFire mCount mMythic mWrongWay xSecret xFishing xTogether xRanked xBoss xCatsDogs xChef xRound xTheEnd
    dWrong dTwin kAdvert kFives pSprint cRun shoes firstLast bigLittle spacetime heartSoul lostFound mMagic mToybox mCold mMaterials mTruth mFarm teaTime rushHour lateLaugh treesDay highTide remember bookDay sdKeyboard gVaults gBarcode gBricks gWhole gMascots gCastle xCasino xCamera xDragons xMusic xMulti xRobots xAliens`,
  rare: `leap year staircase lost wish curfew leet launch zero nines sunrise steps long metronome fade twice bells
    stationBreak partySpell fortnight fridayNight flame round oldNew rally chairs punctuation palindrome breath missing dominoes
    thaw check compass potion contrast balance frontier novel karma wanted continue pets afterlife
    seven birthday yearbook photo newToy firstCredits survivor thirty encore hundred decade book collector wire steady chores
    straight juggler rabbits quarter hatTrick almanac
    fence ducks kilobyte shift
    oldSoldier tank heartbreaker knifeFight cleanHands gnome cake unseen deathless goodBoy plumbing poultry failure triforce notFinal cardboard fortune wakeUp
    uLeap uStorm uFortnight uDecade uCliche uNumbers uLetters uNothing uSpotless uSlow uHardLast
    candlelight fireworks clover smallStep shiver catDay dogDay earthDay thirteenth
    elements allPoints seasons planets jewels pantheon
    vintage30 fiveDecades firstWeekFinish lateFinish birthdayFinish tenCandles
    nineties16 commuter attic cartridge
    vHundred vFortnight vDayWeek vSundays vTwoLoves vTrio vOnOff sdPrime sdHedgehog sdPellet sdPocket sdLegend sdWorldOne sdBlocks sdNormandy sdDoubles
    dPalindrome dLadder dRevolving dSixty dHabit mPoker mGreek mShapes mSchool xDance xUpDown xHoover xValve xStillAlive xPacifist xAgain
    kOff kMph kSpots kDarts dYear dStamp cTriple pWeek uDownpour uMirror meridian siblings shoulders predator shinobi beeDay animalDay sdExtra sdHobbit sdLara sdRing sdPuffball sdBounty sdShotgun gHerbs gBadges gKaraoke gMasks gBoy gEndure xSheep xHats xWedding xMaxed vInner eLetters`,
  epic: `slice twelve dozen patience perfectYear hat keyring
    sideB devoted matchmaker headliners chain mwf fiveActs thereBack golden guard trilogy clockwork epochs thirteen halfway
    insane reclaimer spectre horsemen mileHigh fallen bonfires witcher redeemed uTwoLists borrowed spectrum highStraight quarterCentury birthdayPerfect odyssey
    constellation commons sagaTeller longMemory
    vHeadFirst vTwoYears vForty vAnniversary sdMirror sdRoot dEcho dBeast dTape mWeek mMonths mTenses xSins xNoTakeBacks
    kYear cThousand uThirty uTenYears vFiveHundred eCountdown eRibbons`,
  legendary: `everyDate twins lifer moon institution abcShelf endings skeleton
    seriously hardMode gems threeQuarters
    vYear vCenturion
    vJob fiftyLeft`,
};
export const rarity = new Map(RARITIES.flatMap(name => cards[name].trim().split(/\s+/).map(id => [id, name])));
