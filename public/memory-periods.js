// Local calendar boundaries shared by the offline editor, bulk save and restore.
// A season means the displayed months. Winter starts in the selected December.
export const MEMORY_PARTS = {
  early:[1,4,'Early · Jan–Apr'], mid:[5,8,'Middle · May–Aug'], late:[9,12,'Late · Sep–Dec'],
  'jan-feb':[1,2,'Winter · Jan–Feb'], 'mar-may':[3,5,'Spring · Mar–May'],
  'jun-aug':[6,8,'Summer · Jun–Aug'], 'sep-nov':[9,11,'Autumn / Fall · Sep–Nov'],
  'dec-feb':[12,14,'Winter · Dec–Feb'],
  gift:[12,12,'Got it for Christmas',25],
  ...Object.fromEntries([1,2,3,4,5,6,9,12,18,24].map(n=>['gift-'+n,[12,n,n===1?'A month from Christmas':n+' months from Christmas',25]])),
  christmas:[12,12,'Christmas week · Dec 25–31',25],
  holidays:[12,13,'Holiday break · Dec 25–Jan 6',25,6],
  ...Object.fromEntries(['January','February','March','April','May','June','July','August','September','October','November','December']
    .map((name,i)=>[name.slice(0,3).toLowerCase(),[i+1,i+1,name]])),
  ...Object.fromEntries([1,2,3,4,5,6,9,12,18,24].map(n=>['launch-'+n,[0,n,n===1?'First month from launch':'First '+n+' months from launch']])),
};
export const knownPart = part => typeof part==='string' && Object.hasOwn(MEMORY_PARTS,part);
export const launchPart = part => knownPart(part) && MEMORY_PARTS[part][0]===0;
export const fixedPart = part => knownPart(part) && !['early','mid','late'].includes(part);

// Half-open months, returned as inclusive endpoints for the history engine.
// A Jan 31 launch plus one month includes the last day of February.
export function periodBounds(part, year, release) {
  if (!knownPart(part) || !year) return null;
  year=Number(year);
  const [first,last,,day=1,through]=MEMORY_PARTS[part];
  const launched=release && Number(release.slice(0,4))===year ? new Date(release+'T00:00:00').getTime() : null;
  if (part.startsWith('gift')) {
    const start=new Date(year,11,25).getTime();
    if (launched!=null && start<launched) return null;
    return {start,end:part==='gift' ? start : new Date(year,11+last,25).getTime()-1};
  }
  if (!first) {
    if (!Number.isFinite(launched)) return null;
    const start=new Date(launched);
    const month=start.getMonth()+last;
    const stop=Math.min(start.getDate(),new Date(year,month+1,0).getDate()+1);
    return {start:launched,end:new Date(year,month,stop).getTime()-1};
  }
  const start=new Date(year,first-1,day).getTime();
  const end=new Date(year,last,1).getTime()-1;
  return {start:launched==null ? start : Math.max(start,launched),
    end:through ? new Date(year,last-1,through+1).getTime()-1 : end};
}

export const isGift = part => knownPart(part) && part.startsWith('gift');
export function partLabel(part,year) {
  if (!knownPart(part)) return '';
  if (year && part==='dec-feb') return 'Winter · Dec '+year+' – Feb '+(Number(year)+1);
  const label=MEMORY_PARTS[part][2];
  return label+(year ? ' '+year : ' · Year unknown');
}
export function validPart(part,year,release,now=Date.now()) {
  if (!knownPart(part)) return false;
  if (!year) return fixedPart(part) && !launchPart(part) && (!isGift(part) || part==='gift');
  const bounds=periodBounds(part,year,release);
  return !!bounds && bounds.start<=bounds.end && bounds.start<=now;
}

// Date old games deals in existing minutes. Keep the inclusive calendar days
// visible to the player and never turn an invalid range into a single session.
export const REVIEW_PARTS = ['mar-may','jun-aug','sep-nov','dec-feb','jan-feb','christmas','holidays','gift-1','gift-3','gift-6'];
export function reviewPeriod({year, until=year, part='year', release, limit=Date.now()}) {
  if (!Number.isInteger(year) || year < 1970 || !Number.isInteger(until) || until < year) return {error:'Choose an end year at or after the start year.'};
  const launch = release && new Date((release.length === 4 ? release+'-01-01' : release)+'T00:00:00').getTime();
  let start, end;
  if (REVIEW_PARTS.includes(part) || launchPart(part)) {
    if (until !== year) return {error:'For several years, choose a year, quarter or month instead.'};
    if (launchPart(part) && (release?.length !== 10 || Number(release.slice(0,4)) !== year)) return {error:'Choose the release year to start at launch.'};
    const dates = periodBounds(part,year,launchPart(part) ? release : null);
    if (!dates) return {error:'Choose a different period.'};
    ({start,end} = dates);
    if (part.startsWith('gift-') && start < launch) return {error:'This game came out after that Christmas.'};
  } else {
    const quarter = /^q[1-4]$/.test(part);
    const month = /^m([0-9]|1[01])$/.test(part);
    if (!month && !quarter && part !== 'year') return {error:'Choose a period.'};
    const first = quarter ? (Number(part[1])-1)*3 : month ? Number(part.slice(1)) : 0;
    start = new Date(year,first,1).getTime();
    end = new Date(until,first+(quarter ? 3 : month ? 1 : 12),1).getTime()-1;
  }
  if (launch && end < launch) return {error:'This game had not been released yet. Choose a later period.'};
  start = Math.max(start, launch ?? -Infinity);
  end = Math.min(end, limit, Date.now());
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return {error:'Choose a period before tracking began and no later than today.'};
  // Use daytime timestamps as the old picker does, including for the final day.
  const noon = new Date(start).setHours(12,0,0,0);
  const evening = new Date(end).setHours(20,0,0,0);
  return {start:noon <= end ? noon : start, end:Math.min(evening,end)};
}
