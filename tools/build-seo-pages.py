# Builds the new local and business pages from the insurance.html template (same header, styles, footer).
import re, json, html as H
import pathlib
SITE=str(pathlib.Path(__file__).resolve().parent.parent/'site')+'/'
tpl=open(SITE+'insurance.html').read()
head_css=tpl[tpl.index('<link rel="icon"'):tpl.index('</style>')]
EXTRA='''
.policy p,.policy ul,.policy ol{margin-bottom:16px}.policy h2{margin-top:34px}.policy h3{margin-top:22px}
.policy ul,.policy ol{padding-left:22px}.policy li{margin:6px 0}
.pc{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 20px}.pc span{background:#EEF2EC;border:1px solid #D9DFD6;border-radius:99px;padding:4px 12px;font-weight:600;font-size:.95rem}
.cta{background:#040C18;color:#fff;border-radius:18px;padding:24px 26px;margin:34px 0;display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;border-left:6px solid var(--green)}
.cta p{margin:0!important;color:#C9D2DC}.cta b{display:block;color:#fff;font:700 1.7rem/1.1 'Barlow Condensed',sans-serif;margin-bottom:4px}
.btns{display:flex;gap:10px;flex-wrap:wrap}
.btn{display:inline-block;text-decoration:none;font-weight:700;border-radius:10px;padding:12px 18px;background:var(--green);color:#040C18}
.btn.o{background:transparent;color:#fff;border:1.5px solid rgba(255,255,255,.4)}
.more{background:#EEF2EC;border-radius:16px;padding:18px 22px;margin-top:30px}.more a{color:#1F5C0E;font-weight:600}
.policy a{color:#2E6A12}
.policy a.btn{color:#040C18;text-decoration:none}.policy a.btn.o{color:#fff}
'''
WA='https://wa.me/message/EK6XFRXBKYFLN1'
def cta(title,text):
    return f'''<div class="cta"><div><b>{title}</b><p>{text}</p></div><div class="btns"><a class="btn" href="index.html#quote">Get a price</a><a class="btn o" href="{WA}">WhatsApp</a><a class="btn o" href="tel:+447749818335">Call +44 7749 818335</a></div></div>'''
def page(slug,title,desc,h1,sub,body,schema):
    url='https://www.prjlogistics.co.uk/'+slug
    crumbs={"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Home","item":"https://www.prjlogistics.co.uk/"},{"@type":"ListItem","position":2,"name":h1,"item":url}]}
    t=H.escape(title,quote=True);d=H.escape(desc,quote=True)
    out=f'''<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{t}</title>
<meta name="description" content="{d}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="PRJ Logistics Ltd">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="https://www.prjlogistics.co.uk/og-image-v2.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="PRJ Logistics Ltd logo">
<meta property="og:locale" content="en_GB">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}">
<meta name="twitter:image" content="https://www.prjlogistics.co.uk/og-image-v2.jpg">
{head_css}{EXTRA}</style>
<script type="application/ld+json">
{json.dumps(schema,indent=1,ensure_ascii=False)}
</script>
<script type="application/ld+json">
{json.dumps(crumbs,indent=1,ensure_ascii=False)}
</script>
</head>
<body>
<header><div class="wrap">
    <a class="logo" href="index.html" aria-label="PRJ Logistics Ltd, home"><img src="prj-logistics-logo.webp" alt="PRJ Logistics Ltd" width="340" height="144"></a>
    <a class="back" href="index.html">&larr; Back to website</a>
</div></header>
<main><div class="wrap policy">
    <h1>{h1}</h1>
    <p class="sub">{sub}</p>
{body}
</div></main>
<footer><div class="wrap"><span>&copy; <span id="yr"></span> PRJ Logistics Ltd. Same-day courier, UK.</span><span><a href="index.html">Home</a> &middot; <a href="same-day-courier-reading.html">Reading</a> &middot; <a href="same-day-courier-wokingham.html">Wokingham</a> &middot; <a href="same-day-courier-bracknell.html">Bracknell</a> &middot; <a href="same-day-courier-slough.html">Slough</a> &middot; <a href="same-day-courier-maidenhead.html">Maidenhead</a> &middot; <a href="same-day-courier-newbury.html">Newbury</a> &middot; <a href="same-day-courier-basingstoke.html">Basingstoke</a> &middot; <a href="industries.html">Industries</a> &middot; <a href="courier-for-business.html">For business</a> &middot; <a href="courier-for-builders-merchants.html">Trade deliveries</a> &middot; <a href="courier-for-film-tv-production.html">Film &amp; TV</a> &middot; <a href="track.html">Track delivery</a> &middot; <a href="faq.html">FAQ</a> &middot; <a href="deliveries.html">Completed deliveries</a> &middot; <a href="insurance.html">Insurance</a> &middot; <a href="terms.html">Terms</a> &middot; <a href="privacy.html">Privacy policy</a></span></div></footer>
<script>document.getElementById('yr').textContent=new Date().getFullYear()</script>
</body>
</html>
'''
    open(SITE+slug,'w').write(out)
    words=len(re.sub(r'<[^>]+>',' ',body).split())
    print(slug,'words',words,'title',len(title),'desc',len(desc))

def service(name,area,desc):
    return {"@context":"https://schema.org","@type":"Service","name":name,"serviceType":"Courier service","description":desc,
            "provider":{"@type":"LocalBusiness","@id":"https://www.prjlogistics.co.uk/#business","name":"PRJ Logistics Ltd","url":"https://www.prjlogistics.co.uk/","telephone":"+44 7749 818335"},
            "areaServed":[{"@type":"City","name":a} for a in area]}

# ---------------- Reading ----------------
reading_body=f'''
    <p>PRJ Logistics is a small courier company based in Reading. When you book us, one of our own drivers collects your load in a van and drives it straight to the delivery address. There is no depot, no sorting centre and no swapping between vehicles on the way: one van, one load, straight to the door, usually on the same day.</p>
    <p>You get a clear price before we go. We are not VAT registered, so no VAT is added, and the price you accept is the price you pay as long as the job matches what you told us.</p>
{cta('Need something moved in Reading today?','Tell us where to collect and where to deliver. We reply with a clear price.')}
    <h2>Where we collect in Reading</h2>
    <p>Reading is our home area, so this is where we can usually respond the fastest. We collect from homes, shops, offices, workshops and business parks across Reading postcodes, including:</p>
    <div class="pc"><span>RG1 Reading town centre</span><span>RG2 Whitley, Green Park, Shinfield</span><span>RG4 Caversham</span><span>RG5 Woodley</span><span>RG6 Earley</span><span>RG7 Theale, Burghfield</span><span>RG30 Southcote, Tilehurst</span><span>RG31 Tilehurst, Calcot</span></div>
    <p>We also collect around the wider area, roughly from Newbury to Maidenhead and Ascot, including <a href="same-day-courier-wokingham.html">Wokingham, Bracknell and Twyford</a>. From Reading we deliver anywhere up to 200 miles away, for example to London, Heathrow, Oxford, Southampton, Bristol or Birmingham. Further than that? Just ask.</p>

    <h2>What we can carry</h2>
    <p>We run long wheelbase (LWB) and short wheelbase (SWB) vans, each taking loads up to approximately 1,100 kg. That covers most same-day work from Reading:</p>
    <ul>
      <li><b>Documents and parcels</b> that need to arrive today, not tomorrow.</li>
      <li><b>Parts and equipment</b> for workshops, engineers and production lines that cannot wait.</li>
      <li><b>Pallets and trade stock.</b> Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.</li>
      <li><b>Furniture and large items</b> for shops, makers and private customers.</li>
    </ul>
    <p>Not sure which van you need? Tell us roughly what you are sending and how heavy it is, and we will pick the right vehicle. A rough weight is fine.</p>

    <h2>How booking a same-day courier in Reading works</h2>
    <ol>
      <li><b>Ask for a price.</b> Use the quote form on our home page, message us on WhatsApp or call. Collections run Monday to Friday, between 08:00 and 18:00.</li>
      <li><b>Accept your price.</b> One clear, all-inclusive price, agreed before we go. Private customers pay by card through a secure link; businesses can ask to pay by invoice.</li>
      <li><b>We collect.</b> Your driver arrives at the agreed time, checks the load and secures it for the journey.</li>
      <li><b>We deliver with proof.</b> The van goes straight to the address. You can follow the job on our <a href="track.html">tracking page</a>, and we photograph the delivery and record the name of the person who received it.</li>
    </ol>
    <p>If you book later in the day, we can often still collect after 4pm, but same-day delivery is not guaranteed for late bookings. We will always tell you honestly before you accept.</p>

    <h2>Why Reading customers choose a local courier</h2>
    <p>Both of our directors started out as couriers, driving these routes every day. That is why we keep things simple: you talk to the people who actually do the job, not a call centre, and your load gets personal attention from collection to delivery.</p>
    <ul>
      <li><b>Price confirmed before we go</b>, with no VAT added.</li>
      <li><b>A dedicated van</b> for your load, with no transfers between vehicles.</li>
      <li><b>Photo proof of delivery</b> and a reference number you can track.</li>
      <li><b>Insured</b> with goods in transit and public liability cover. <a href="insurance.html">Read about our insurance</a>.</li>
    </ul>

    <h2>Regular deliveries for Reading businesses</h2>
    <p>If your business sends parts, stock or documents every week, we can agree rates and invoice terms, with payment within 7 days, and give you priority when you need a van in a hurry. See our page for <a href="courier-for-business.html">business deliveries</a>.</p>
{cta('Get your Reading courier price','Send us the collection and delivery address and we will reply with a clear price.')}
    <div class="more">More: <a href="faq.html">Same-day courier FAQs</a> &middot; <a href="deliveries.html">Recent deliveries</a> &middot; <a href="insurance.html">Insurance</a> &middot; <a href="terms.html">Terms</a></div>
'''
page('same-day-courier-reading.html','Same-day courier in Reading | PRJ Logistics Ltd',
     'Local same-day van courier in Reading. Price confirmed before we go, no VAT added. LWB and SWB vans up to 1,100 kg, delivering up to 200 miles.',
     'Same-day courier in Reading','A local van courier for urgent parcels, parts, pallets and furniture. Collected in Reading and driven straight to the door.',
     reading_body,service('Same-day courier in Reading',['Reading','Caversham','Woodley','Earley','Tilehurst','Theale','Shinfield'],'Same-day van courier collecting across Reading and delivering up to 200 miles away, with the price confirmed before collection and no VAT added.'))

# ---------------- Wokingham ----------------
wok_body=f'''
    <p>PRJ Logistics collects across Wokingham and the surrounding towns and villages, and drives your load straight to its destination, usually on the same day. We are a local company based next door in Reading, so Wokingham is part of our home area, not a long detour for a national network.</p>
    <p>Every job gets its own van and a clear price before we go. We are not VAT registered, so no VAT is added to the price you agree.</p>
{cta('Need a same-day courier in Wokingham?','Tell us where to collect and where to deliver. We reply with a clear price.')}
    <h2>Areas we cover around Wokingham</h2>
    <p>We collect from homes, shops, workshops, offices and business parks across the Wokingham area, including:</p>
    <div class="pc"><span>RG40 Wokingham, Finchampstead</span><span>RG41 Wokingham, Winnersh</span><span>RG12 and RG42 Bracknell</span><span>RG45 Crowthorne</span><span>RG10 Twyford, Wargrave</span><span>Arborfield</span><span>Ascot</span></div>
    <p>From there we deliver anywhere up to 200 miles away, for example to London, Heathrow, Oxford, Southampton, Bristol or Birmingham. We also cover <a href="same-day-courier-reading.html">all of Reading</a>. Need something further? Ask us and we will tell you straight away whether we can do it.</p>

    <h2>Typical same-day jobs from Wokingham</h2>
    <p>Most of our Wokingham work is for local businesses that need something moved today, plus private customers with a single large item. For example:</p>
    <ul>
      <li><b>Urgent parts and equipment</b> for engineers, workshops and offices on business parks such as Winnersh Triangle.</li>
      <li><b>Stock and orders</b> for local shops and online sellers that need to reach a customer or a warehouse the same day.</li>
      <li><b>Pallets and trade materials.</b> Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.</li>
      <li><b>Furniture and large items</b> bought locally or online that will not fit in a car.</li>
    </ul>

    <h2>Our vans</h2>
    <p>We run long wheelbase (LWB) and short wheelbase (SWB) vans, each taking up to approximately 1,100 kg. The SWB is quick and flexible for urgent, medium-sized jobs; the LWB takes bulky and heavy loads, including pallets. Tell us roughly what you are sending and we will match the van to the load.</p>

    <h2>How it works</h2>
    <ol>
      <li><b>Get a price</b> with the quote form on our home page, on WhatsApp or by phone. Collections run Monday to Friday, between 08:00 and 18:00.</li>
      <li><b>Accept the price.</b> It is all-inclusive and agreed before we go. Businesses can ask to pay by invoice.</li>
      <li><b>We collect and drive straight there.</b> One van, one load, no transfers on the way.</li>
      <li><b>Proof of delivery.</b> We photograph the delivery and record who received it, and you can follow the job on our <a href="track.html">tracking page</a>.</li>
    </ol>
    <p>Bookings after 4pm can often still be collected, but same-day delivery is not guaranteed for late bookings. We will tell you honestly before you accept.</p>

    <h2>Why a local courier for Wokingham</h2>
    <p>Our directors started out as couriers driving these roads every day. You speak to the people who do the job, you know the price before we set off, and your goods are covered by our goods in transit and public liability insurance (<a href="insurance.html">details here</a>).</p>
    <p>For businesses with regular deliveries, we agree rates and invoice terms with payment within 7 days. See <a href="courier-for-business.html">courier services for business</a>.</p>

    <h2>Questions from Wokingham customers</h2>
    <h3>How quickly can you collect?</h3>
    <p>It depends on where our vans are when you call. We tell you the collection time together with the price, so you can decide before you book.</p>
    <h3>Can you deliver a pallet to a house?</h3>
    <p>Yes, as long as someone can take it off the van. We have no tail lift, so a forklift, or enough people to unload by hand, is needed at the delivery address. The pallet stays with your goods.</p>
    <h3>Will the price change on the day?</h3>
    <p>No, as long as the job matches what you told us. The only possible extras, such as waiting over 20 minutes or an extra stop, are listed in our <a href="faq.html">FAQ</a> and <a href="terms.html">terms</a>.</p>
{cta('Get your Wokingham courier price','Send us the collection and delivery address and we will reply with a clear price.')}
    <div class="more">More: <a href="faq.html">Same-day courier FAQs</a> &middot; <a href="deliveries.html">Recent deliveries</a> &middot; <a href="insurance.html">Insurance</a> &middot; <a href="terms.html">Terms</a></div>
'''
page('same-day-courier-wokingham.html','Same-day courier in Wokingham | PRJ Logistics Ltd',
     'Same-day van courier in Wokingham, Bracknell, Winnersh and Twyford. Clear price before we go, no VAT added, LWB and SWB vans up to 1,100 kg.',
     'Same-day courier in Wokingham','Local same-day van deliveries from Wokingham, Bracknell and the villages around, straight to the door.',
     wok_body,service('Same-day courier in Wokingham',['Wokingham','Bracknell','Winnersh','Crowthorne','Finchampstead','Twyford','Wargrave'],'Same-day van courier collecting across Wokingham and Bracknell and delivering up to 200 miles away, with the price confirmed before collection and no VAT added.'))

# ---------------- Business ----------------
biz_body=f'''
    <p>Most of our work is for businesses in Reading, Wokingham and the towns around them. When something has to move today, you want one number to call, a driver who turns up, a clear price and proof that it arrived. That is what we do.</p>
{cta('Talk to us about your deliveries','A short call is enough to agree how we work together.')}
    <h2>What businesses get from PRJ Logistics</h2>
    <ul>
      <li><b>Agreed rates and priority booking</b> for companies with repeat deliveries.</li>
      <li><b>Pay by invoice.</b> After a short conversation we can agree invoice terms, with payment within 7 days.</li>
      <li><b>No VAT added.</b> We are not VAT registered, so the price you agree is the price you pay.</li>
      <li><b>One van, one load.</b> Your goods go straight from collection to delivery, with no depot and no transfers.</li>
      <li><b>Proof of delivery for every job.</b> A photo at delivery, the name of the person who received it, and a reference you can <a href="track.html">track</a>.</li>
      <li><b>Insured.</b> Goods in transit and public liability cover. <a href="insurance.html">Insurance details</a>.</li>
      <li><b>Real people.</b> You talk to the directors who run the vans, not a call centre.</li>
    </ul>

    <h2>Who we work for</h2>
    <p>Our vans are set up for the kind of urgent and regular work that local businesses send every week:</p>
    <ul>
      <li><b>Printers and sign makers:</b> finished jobs to customers and events, on deadline.</li>
      <li><b>Furniture makers, joiners and kitchen fitters:</b> finished pieces and materials, handled with care.</li>
      <li><b>Garages and motor factors:</b> urgent parts between branches, suppliers and workshops.</li>
      <li><b>Builders' merchants and trade suppliers:</b> trade stock and materials to site or to a customer. <a href="courier-for-builders-merchants.html">Trade deliveries</a>.</li>
      <li><b>Manufacturers and workshops:</b> components, samples and equipment between sites.</li>
      <li><b>Shops and online sellers:</b> same-day orders and stock transfers.</li>
      <li><b>Film and TV productions:</b> props, kit and materials between studios, workshops and hire companies. <a href="courier-for-film-tv-production.html">Film and TV runs</a>.</li>
    </ul>

    <h2>Urgent jobs and regular runs</h2>
    <p><b>Urgent:</b> call or message us, tell us what is going where, and we give you a price before we go. Collections run Monday to Friday, between 08:00 and 18:00. After 4pm we can often still collect, though same-day delivery is not guaranteed for late bookings.</p>
    <p><b>Regular:</b> if you send on fixed days or to the same places, we can plan a regular run with agreed rates, so you do not need a new quote every time.</p>
    <p><b>Collection area:</b> around <a href="same-day-courier-reading.html">Reading</a> and <a href="same-day-courier-wokingham.html">Wokingham</a>, roughly from Newbury to Maidenhead and Ascot. <b>Delivery:</b> anywhere up to 200 miles from Reading, including London, Heathrow, Oxford, Southampton, Bristol and Birmingham.</p>

    <h2>Our vans</h2>
    <p>Long wheelbase (LWB) and short wheelbase (SWB) vans, each taking up to approximately 1,100 kg: from a single urgent box to several pallets. Our vans have no tail lift, so pallets need a forklift, or enough people to unload by hand, at both ends.</p>

    <h2>Subcontract work for other couriers</h2>
    <p>Need extra van capacity, or cover for a route outside your area? We take overflow work from other courier and logistics companies and deliver under your instructions, with photo proof of delivery you can pass on to your customer.</p>

    <h2>How to get started</h2>
    <ol>
      <li>Call, message us on WhatsApp or use the quote form for your first job.</li>
      <li>Tell us how often you send, where to and what, and whether you would like to pay by invoice.</li>
      <li>We agree rates and terms, and you have one number for every delivery after that.</li>
    </ol>

    <h2>Questions businesses ask</h2>
    <h3>Can you collect from our supplier and deliver to us?</h3>
    <p>Yes, if the supplier is in our collection area around Reading and Wokingham. Give us both addresses and the contact on site, and we will arrange the rest.</p>
    <h3>What happens if a delivery cannot be made?</h3>
    <p>We call you straight away and agree what to do. Failed delivery and waiting time charges are listed in our <a href="terms.html">terms</a>, and if we cannot carry out your job at all, you get a full refund.</p>
    <h3>Do we need a contract?</h3>
    <p>No. You can book single jobs whenever you need them. For regular work we simply agree rates and invoice terms in writing, by email.</p>
{cta('Set up deliveries for your business','Call, WhatsApp or ask for a price for your next job.')}
    <div class="more">More: <a href="faq.html">Same-day courier FAQs</a> &middot; <a href="deliveries.html">Recent deliveries</a> &middot; <a href="terms.html">Terms</a></div>
'''
page('courier-for-business.html','Business courier in Reading and Wokingham | PRJ Logistics',
     'Same-day and regular van deliveries for businesses in Reading and Wokingham. Agreed rates, invoice terms, no VAT added and photo proof of delivery.',
     'Business courier in Reading and Wokingham','Urgent and regular van deliveries for local businesses, with agreed rates, invoices and proof of delivery for every job.',
     biz_body,service('Business courier in Reading and Wokingham',['Reading','Wokingham','Bracknell','Newbury','Maidenhead','Ascot'],'Same-day and regular van deliveries for businesses, with agreed rates, invoice terms, no VAT added and photo proof of delivery.'))

# ---------------- Trade: builders' merchants ----------------
trade_body=f"""
    <p>When a job on site stops because something is missing, every hour costs the builder money, and the customer remembers who got it there. PRJ Logistics is a local same-day van courier based in Reading. We collect from your branch or yard and drive the order straight to site or to your customer, usually the same day.</p>
    <p>For merchants and wholesalers that means a delivery option you can offer without running another van of your own: you take the order, we deliver it, and you get photo proof that it arrived.</p>
{cta('Need an order on site today?','Tell us the branch, the site address and what is going. We reply with a clear price.')}
    <h2>Who we deliver for</h2>
    <ul>
      <li><b>Builders' merchants</b>: bagged materials, fixings, tools and part loads to site.</li>
      <li><b>Plumbing and heating wholesalers</b>: boilers, cylinders, radiators and fittings for an install that cannot wait.</li>
      <li><b>Electrical wholesalers</b>: cable, consumer units, lighting and components.</li>
      <li><b>Timber, tile, kitchen and bathroom suppliers</b>: finished goods to homes and fitters.</li>
      <li><b>Tool and plant hire</b>: equipment out to site and back.</li>
    </ul>

    <h2>How it works for your branch</h2>
    <ol>
      <li><b>You call or message</b> with the collection branch, the site address, a site contact and roughly what is going (pallets, weight, longest item).</li>
      <li><b>We give you a price before we go.</b> For regular work we agree rates in advance, so your counter staff can quote the customer straight away.</li>
      <li><b>We collect and drive straight to site.</b> One van, one load, no depot and no transfers.</li>
      <li><b>Photo proof on site.</b> We photograph the delivery and record who took it, so there is no argument later about what arrived and when. You can follow each job on our <a href="track.html">tracking page</a>.</li>
    </ol>

    <h2>What fits in our vans</h2>
    <p>We run long wheelbase (LWB) and short wheelbase (SWB) vans, each taking up to approximately 1,100 kg: from a single urgent box of fittings to several pallets. Two things to know before you book:</p>
    <ul>
      <li><b>No tail lift.</b> Pallets need a forklift, or enough people to unload by hand, at both the branch and the site.</li>
      <li><b>Long items</b> such as pipe, cable drums or timber: tell us the longest length and we will check it fits before we accept the job.</li>
    </ul>

    <h2>Why merchants use a local courier</h2>
    <ul>
      <li><b>Same-day, not next-day.</b> Collections Monday to Friday, 08:00 to 18:00. After 4pm we can often still collect, though same-day delivery is not guaranteed for late bookings.</li>
      <li><b>Pay by invoice.</b> After a short conversation we agree invoice terms, with payment within 7 days.</li>
      <li><b>No VAT added</b> to the price you agree.</li>
      <li><b>Insured</b> with goods in transit and public liability cover. <a href="insurance.html">Insurance details</a>.</li>
      <li><b>One number</b> for every delivery, answered by the people who run the vans.</li>
    </ul>
    <p>We collect around <a href="same-day-courier-reading.html">Reading</a> and <a href="same-day-courier-wokingham.html">Wokingham</a>, roughly from Newbury to Maidenhead and Ascot, and deliver up to 200 miles from Reading.</p>

    <h2>Questions from merchants</h2>
    <h3>Can the driver call the site before arriving?</h3>
    <p>Yes. Give us the site contact's number and the driver will call ahead, so someone is ready to unload.</p>
    <h3>What if nobody is on site?</h3>
    <p>We call you and the site contact straight away and agree what to do. Waiting time and failed delivery charges are listed in our <a href="terms.html">terms</a>, so there are no surprises.</p>
    <h3>Can we book several drops on one run?</h3>
    <p>Yes. Extra stops are priced into the quote before we go.</p>
{cta('Add same-day delivery to your counter','Call, WhatsApp or ask for a price for your next order.')}
    <div class="more">More: <a href="courier-for-business.html">Courier for business</a> &middot; <a href="faq.html">FAQs</a> &middot; <a href="deliveries.html">Recent deliveries</a> &middot; <a href="terms.html">Terms</a></div>
"""
page('courier-for-builders-merchants.html',"Same-day courier for builders' merchants | PRJ Logistics",
     "Same-day van delivery from builders' merchants and trade wholesalers to site around Reading and Wokingham. Photo proof, invoice terms, no VAT added.",
     "Same-day courier for builders' merchants","Trade orders from your branch to site or to your customer the same day, with photo proof of delivery.",
     trade_body,service("Same-day trade delivery for builders' merchants",['Reading','Wokingham','Bracknell','Newbury','Maidenhead','Ascot'],"Same-day van delivery for builders' merchants, plumbing, electrical and timber suppliers, from branch to site, with photo proof of delivery and invoice terms."))

# ---------------- Film and TV ----------------
film_body=f"""
    <p>Productions run on tight schedules, and a missing prop, costume rail or piece of kit can hold up a whole unit. PRJ Logistics is a same-day van courier based in Reading, a short drive from the studios around the Thames Valley and west London. We pick up from hire houses, workshops, prop stores and suppliers and drive the load straight to set, stage or unit base.</p>
    <p>You get a clear price before we go, one van for your load, and a photo when it arrives, so the production office knows it is there without chasing.</p>
{cta('Need something on set today?','Tell us the pick-up, the studio or location and what is going. We reply with a clear price.')}
    <h2>What we move for productions</h2>
    <ul>
      <li><b>Props and set dressing</b> from prop hire, makers and buyers.</li>
      <li><b>Costume</b> on rails or in boxes, between suppliers, workrooms and set.</li>
      <li><b>Kit and equipment</b> from hire companies, including returns at wrap.</li>
      <li><b>Construction materials</b> for the art department, from merchants and timber yards.</li>
      <li><b>Office and unit supplies</b> when something is needed today, not tomorrow.</li>
    </ul>

    <h2>Studios and locations we cover</h2>
    <p>We collect around <a href="same-day-courier-reading.html">Reading</a> and <a href="same-day-courier-wokingham.html">Wokingham</a>, roughly from Newbury to Maidenhead and Ascot, which puts studios in Shinfield, Bray and the wider Thames Valley close to home. We deliver anywhere up to 200 miles from Reading, including London, so a pick-up here can go straight to a studio or location further away.</p>

    <h2>How booking works</h2>
    <ol>
      <li><b>Call or message the details:</b> pick-up, drop-off (stage, gate or unit base), contact on the day, and what is going, with rough sizes and weight.</li>
      <li><b>We confirm a price before we go.</b> For a production with regular runs we can agree rates for the whole shoot.</li>
      <li><b>We collect and drive straight there.</b> One van, one load, no depot.</li>
      <li><b>Photo on delivery.</b> We photograph the drop and record who took it, and you can follow each job on our <a href="track.html">tracking page</a>.</li>
    </ol>
    <p>Our normal collection hours are Monday to Friday, 08:00 to 18:00. Need an early start, an evening or a weekend run? Ask us: we will tell you straight away whether we can do it.</p>

    <h2>Our vans</h2>
    <p>Long wheelbase (LWB) and short wheelbase (SWB) vans, each taking up to approximately 1,100 kg. The LWB suits bulky props, flats and rails; the SWB is quick for urgent smaller runs. There is no tail lift, so heavy items need a forklift or enough hands at both ends. Tell us the biggest item and we will match the van.</p>

    <h2>Why productions use PRJ</h2>
    <ul>
      <li><b>Price confirmed before we go</b>, with no VAT added.</li>
      <li><b>Pay by invoice</b>: after a short conversation we agree invoice terms, with payment within 7 days.</li>
      <li><b>Insured</b> with goods in transit and public liability cover. <a href="insurance.html">Insurance details</a>.</li>
      <li><b>Direct line to the directors</b> who run the vans, not a call centre.</li>
    </ul>

    <h2>Questions from production offices</h2>
    <h3>Can you deliver to a studio gate with security?</h3>
    <p>Yes. Send us the gate details, the name to give security and the contact on the day, and the driver will follow the studio's arrival process.</p>
    <h3>Can you collect returns at wrap?</h3>
    <p>Yes. We can collect from set or unit base and return hired items to the supplier, with a photo of each drop as proof of return.</p>
{cta('Book a run for your production','Call, WhatsApp or ask for a price.')}
    <div class="more">More: <a href="courier-for-business.html">Courier for business</a> &middot; <a href="faq.html">FAQs</a> &middot; <a href="insurance.html">Insurance</a> &middot; <a href="terms.html">Terms</a></div>
"""
page('courier-for-film-tv-production.html','Courier for film and TV productions | PRJ Logistics',
     'Same-day van runs for film and TV productions around Reading and the Thames Valley: props, costume and kit to set. Photo proof, invoice terms.',
     'Courier for film and TV productions','Same-day runs for props, costume and kit, from suppliers and workshops straight to set.',
     film_body,service('Courier for film and TV productions',['Reading','Wokingham','Shinfield','Bray','Maidenhead','London'],'Same-day van courier for film and TV productions: props, costume, kit and materials from suppliers to studios and locations, with photo proof of delivery.'))

# ---------------- Towns around Reading (each with its own local detail, not copies) ----------------
TOWNS=[
 dict(slug='same-day-courier-bracknell.html',town='Bracknell',county='Berkshire',
  title='Same-day courier in Bracknell | PRJ Logistics Ltd',
  desc='Same-day van courier in Bracknell, Binfield, Sandhurst and Crowthorne. Clear price before we go, no VAT added, LWB and SWB vans up to 1,100 kg.',
  sub='Local same-day van deliveries from Bracknell, the industrial estates and the villages around, straight to the door.',
  intro="Bracknell is about twelve miles from our base in Reading, so it is a regular part of our day, not a long detour for a national network. We collect from offices, print shops, trade counters and homes across the town and drive the load straight to where it needs to go, usually the same day.",
  pcs=['RG12 Bracknell','RG42 Bracknell, Binfield, Warfield','RG45 Crowthorne','GU47 Sandhurst, Owlsmoor','SL5 Ascot','RG40 Wokingham'],
  places="We regularly collect from the Western and Southern Industrial Areas, the business parks around the town and shops near The Lexicon. If your goods are ready at a trade counter or a loading bay, tell us the opening times and we will plan the collection around them.",
  jobs=[('Print and display work','finished print jobs, banners and signs from Bracknell printers to customers and events, on deadline.'),
        ('Parts for engineers and offices','equipment and spares to sites across the Thames Valley and London the same day.'),
        ('Trade stock and pallets','from merchants and wholesalers to building sites. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.'),
        ('Furniture and large items','bought locally or online that will not fit in a car.')],
  routes='Typical runs from Bracknell go to London, Heathrow, Reading, Basingstoke, Southampton and the south coast, and up the M4 to Bristol.',
  faq=[('Do you deliver from Bracknell to Hampshire and the south coast?','Yes. Runs to Basingstoke, Winchester, Southampton and Fareham are common for us. Tell us the address and we reply with the price and a delivery time.'),
       ('Can you collect from a print shop or trade counter that closes early?','Yes. Give us the closing time when you ask for a price and we will plan the collection before it.')],
  areas=['Bracknell','Binfield','Warfield','Crowthorne','Sandhurst','Ascot']),
 dict(slug='same-day-courier-slough.html',town='Slough',county='Berkshire',
  title='Same-day courier in Slough | PRJ Logistics Ltd',
  desc='Same-day van courier in Slough, Langley, Burnham and Colnbrook, close to Heathrow. Clear price before we go, no VAT added, vans up to 1,100 kg.',
  sub='Same-day van deliveries from Slough, the trading estate and the Heathrow side of Berkshire, straight to the door.',
  intro="Slough is one of the busiest business areas in the Thames Valley, and a lot of what is made, stored or repaired there has to be somewhere else today. We collect across Slough and drive the load straight to the delivery address, with one van doing one job.",
  pcs=['SL1 Slough, Burnham','SL2 Farnham Royal, Stoke Poges','SL3 Langley, Colnbrook, Datchet','SL4 Windsor, Eton','SL6 Maidenhead'],
  places="We collect from units on Slough Trading Estate, warehouses towards Colnbrook and Poyle, offices in the town centre and homes across the SL postcodes. Many units have set loading times, so tell us yours when you ask for a price.",
  jobs=[('Urgent parts and stock','from trading estate units to customers, other branches or production lines.'),
        ('Airport and freight runs','to and from cargo agents around Heathrow, when a consignment has to make a flight or reach a customer the same day.'),
        ('Pallets and boxed goods','from warehouses to shops and sites. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.'),
        ('Office moves and equipment','IT kit, files and furniture between offices.')],
  routes='From Slough we deliver across London and the M25, to Reading, Oxford and Milton Keynes, and down to the south coast or out to Bristol.',
  faq=[('Do you go to Heathrow cargo agents?','Yes. Give us the agent name, the shed address and any booking reference, and we will deliver to the right door.'),
       ('Can you collect from a unit on the trading estate?','Yes. Tell us the unit number, the gate or loading bay and the times it is open, and we plan the collection around them.')],
  areas=['Slough','Langley','Burnham','Colnbrook','Datchet','Windsor']),
 dict(slug='same-day-courier-maidenhead.html',town='Maidenhead',county='Berkshire',
  title='Same-day courier in Maidenhead | PRJ Logistics Ltd',
  desc='Same-day van courier in Maidenhead, Windsor, Cookham and Marlow. Clear price before we go, no VAT added, LWB and SWB vans up to 1,100 kg.',
  sub='Same-day van deliveries from Maidenhead, Windsor and the towns along the Thames, straight to the door.',
  intro="Maidenhead sits between Reading and London on the M4, which makes it an easy place for us to collect from on the way in either direction. We collect from offices, workshops, shops and homes and drive the load straight to the delivery address, usually the same day.",
  pcs=['SL6 Maidenhead, Cookham, Bray, Taplow','SL4 Windsor','SL7 Marlow','SL8 Bourne End','RG10 Twyford, Wargrave'],
  places="We collect from offices and business parks around Maidenhead, independent shops and makers in the town and along the river, and homes across the SL postcodes.",
  jobs=[('Documents and contracts','that need to be signed or delivered in person today, in London or across the South East.'),
        ('Equipment and stock','for offices, events and studios, including runs to the film and TV studios in the area. See our <a href="courier-for-film-tv-production.html">film and TV page</a>.'),
        ('Furniture and finished pieces','from makers and shops to customers, loaded and secured with care.'),
        ('Pallets and trade materials','to sites and shops. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.')],
  routes='Typical runs from Maidenhead go into central London, to Heathrow and Gatwick, to Oxford and High Wycombe, and west to Reading, Newbury and Bristol.',
  faq=[('Do you deliver into central London?','Yes. Tell us the full address and any loading or access details, and we include them in the plan. Any congestion or parking charges are agreed in the price before we go.'),
       ('Can you do a collection in Windsor or Marlow?','Yes. Both are within our normal area. Give us both addresses and we reply with the price.')],
  areas=['Maidenhead','Windsor','Cookham','Bray','Marlow','Taplow']),
 dict(slug='same-day-courier-newbury.html',town='Newbury',county='Berkshire',
  title='Same-day courier in Newbury | PRJ Logistics Ltd',
  desc='Same-day van courier in Newbury, Thatcham and Hungerford. Clear price before we go, no VAT added, LWB and SWB vans up to 1,100 kg, up to 200 miles.',
  sub='Same-day van deliveries from Newbury, Thatcham and West Berkshire, straight to the door.',
  intro="Newbury is straight down the A4 and M4 from our base in Reading, so we cover West Berkshire every week. We collect from business parks, workshops, farms and homes and drive the load straight to the delivery address, with no depot and no transfers on the way.",
  pcs=['RG14 Newbury','RG18 and RG19 Thatcham','RG17 Hungerford, Lambourn','RG20 villages around Newbury','RG7 Theale, Burghfield'],
  places="We collect from business parks around Newbury and Thatcham, from rural businesses and estates where access needs planning, and from homes across West Berkshire. If the collection is down a farm track or at a site with gate times, tell us and we plan for it.",
  jobs=[('Parts and equipment','for engineers, agricultural and motor businesses that need a part today, not next week.'),
        ('Stock for shops and online sellers','to customers and warehouses across the South.'),
        ('Pallets and trade materials','to sites and yards. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.'),
        ('Furniture and antiques','between shops, auction rooms and homes, loaded and secured with care.')],
  routes='From Newbury we deliver to Reading, Oxford, Swindon, Basingstoke and Southampton, east to London and Heathrow, and west to Bristol and Bath.',
  faq=[('Do you cover villages and farms around Newbury?','Yes. Give us the postcode and any access details, such as gate codes or the best place for a van to stop.'),
       ('Can you deliver from Newbury to London the same day?','Usually yes, if we can collect in good time. We tell you the delivery time together with the price, before you book.')],
  areas=['Newbury','Thatcham','Hungerford','Lambourn','Theale']),
 dict(slug='same-day-courier-basingstoke.html',town='Basingstoke',county='Hampshire',
  title='Same-day courier in Basingstoke | PRJ Logistics Ltd',
  desc='Same-day van courier in Basingstoke, Chineham and Tadley. Clear price before we go, no VAT added, LWB and SWB vans up to 1,100 kg, up to 200 miles.',
  sub='Same-day van deliveries from Basingstoke and north Hampshire, straight to the door.',
  intro="Basingstoke is about sixteen miles south of Reading on the A33, so north Hampshire is a normal part of our area. We collect from industrial estates, offices, shops and homes and drive the load straight to the delivery address, usually the same day.",
  pcs=['RG21 Basingstoke town centre','RG22 Basingstoke south and west','RG23 Oakley, Kempshott','RG24 Chineham, Old Basing, Daneshill','RG26 Tadley','RG27 Hook'],
  places="We collect from the industrial estates around Basingstoke such as Viables, Daneshill and Chineham, from offices in the town centre and from homes across the RG2x postcodes. If your site has loading bay times or a gatehouse, tell us when you ask for a price.",
  jobs=[('Urgent parts and equipment','for engineers, manufacturers and offices across Hampshire, Berkshire and London.'),
        ('Stock and orders','from warehouses to shops, customers and other branches the same day.'),
        ('Pallets and trade materials','to building sites and yards. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends.'),
        ('Print, displays and event kit','to venues and exhibitions on deadline.')],
  routes='From Basingstoke we deliver to Reading, Southampton, Winchester and Portsmouth, into London and to Heathrow, and along the M3 and M4.',
  faq=[('Do you cover Hampshire as well as Berkshire?','Yes. North Hampshire, including Basingstoke, Hook and Tadley, is part of our regular area, and we deliver anywhere up to 200 miles away.'),
       ('Can you deliver from Basingstoke to Southampton port or the south coast?','Yes. Tell us the exact address and any booking or gate details, and we reply with the price and a delivery time.')],
  areas=['Basingstoke','Chineham','Old Basing','Tadley','Hook']),
]
def town_body(t):
    T=t['town']
    jobs=''.join(f"      <li><b>{a}:</b> {b}</li>\n" for a,b in t['jobs'])
    faq=''.join(f"    <h3>{H.escape(q)}</h3>\n    <p>{a}</p>\n" for q,a in t['faq'])
    pcs=''.join(f'<span>{H.escape(p)}</span>' for p in t['pcs'])
    return f'''
    <p>{t["intro"]}</p>
    <p>Every job gets its own van and a clear price before we go. We are not VAT registered, so no VAT is added to the price you agree.</p>
{cta(f'Need a same-day courier in {T}?','Tell us where to collect and where to deliver. We reply with a clear price.')}
    <h2>Where we collect around {T}</h2>
    <div class="pc">{pcs}</div>
    <p>{t["places"]}</p>
    <p>{t["routes"]} We deliver anywhere up to 200 miles away. Need something further? Ask and we will tell you straight away.</p>

    <h2>Typical same-day jobs from {T}</h2>
    <ul>
{jobs}    </ul>

    <h2>Our vans</h2>
    <p>We run long wheelbase (LWB) and short wheelbase (SWB) vans, each taking up to approximately 1,100 kg. Tell us roughly what you are sending and how heavy it is, and we match the van to the load. A rough weight is fine.</p>

    <h2>How booking works</h2>
    <ol>
      <li><b>Get a price</b> with the quote form on our home page, on WhatsApp or by phone. Collections run Monday to Friday, between 08:00 and 18:00.</li>
      <li><b>Accept the price.</b> It is all-inclusive and agreed before we go. Businesses can ask to pay by invoice.</li>
      <li><b>We collect and drive straight there.</b> One van, one load, no transfers on the way.</li>
      <li><b>Proof of delivery.</b> We photograph the delivery and record who received it, and you can follow the job on our <a href="track.html">tracking page</a>.</li>
    </ol>
    <p>Bookings after 4pm can often still be collected, but same-day delivery is not guaranteed for late bookings. We will tell you honestly before you accept.</p>

    <h2>Questions from {T} customers</h2>
{faq}    <h3>Are my goods insured?</h3>
    <p>Yes. We carry goods in transit and public liability insurance. <a href="insurance.html">Read about our insurance</a>.</p>
    <p>Sending regularly from {T}? We agree rates and invoice terms for businesses, with payment within 7 days. See <a href="courier-for-business.html">courier services for business</a>.</p>
{cta(f'Get your {T} courier price','Send us the collection and delivery address and we will reply with a clear price.')}
    <div class="more">Nearby: <a href="same-day-courier-reading.html">Reading</a> &middot; <a href="same-day-courier-wokingham.html">Wokingham</a> &middot; {" &middot; ".join(f'<a href="{o["slug"]}">{o["town"]}</a>' for o in TOWNS if o is not t)} &middot; <a href="faq.html">FAQs</a></div>
'''
for t in TOWNS:
    page(t['slug'],t['title'],t['desc'],f"Same-day courier in {t['town']}",t['sub'],town_body(t),
         service(f"Same-day courier in {t['town']}",t['areas'],f"Same-day van courier collecting across {t['town']} and {t['county']} and delivering up to 200 miles away, with the price confirmed before collection and no VAT added."))

# ---------------- 404: a friendly page instead of the IONOS error (not indexed) ----------------
nf_body=f'''
    <p>The address you opened does not exist, or the page has moved. Everything you need is one click away:</p>
{cta('Need something delivered today?','Tell us where to collect and where to deliver. We reply with a clear price.')}
    <h2>Popular pages</h2>
    <ul>
      <li><a href="index.html#quote">Get a price for a same-day delivery</a></li>
      <li><a href="track.html">Track a delivery</a> with your reference number</li>
      <li><a href="faq.html">Questions about our service</a></li>
      <li><a href="insurance.html">Insurance</a> and <a href="terms.html">terms</a></li>
    </ul>
    <h2>Areas we cover</h2>
    <div class="pc"><a href="same-day-courier-reading.html">Reading</a> <a href="same-day-courier-wokingham.html">Wokingham</a> {" ".join(f'<a href="{t["slug"]}">{t["town"]}</a>' for t in TOWNS)}</div>
'''
page('404.html','Page not found | PRJ Logistics Ltd','This page does not exist. Get a price for a same-day courier, track a delivery or see the areas we cover.',
     'Sorry, this page was not found','But we can still get your delivery moving today.',nf_body,
     {"@context":"https://schema.org","@type":"WebPage","name":"Page not found"})
s=open(SITE+'404.html').read()
s=s.replace(re.search(r'<link rel="canonical"[^>]*>\n',s).group(0),'<meta name="robots" content="noindex">\n')
s=s.replace('href="index.html','href="/index.html').replace('href="same-day','href="/same-day').replace('href="track.html','href="/track.html').replace('href="faq.html','href="/faq.html').replace('href="insurance.html','href="/insurance.html').replace('href="terms.html','href="/terms.html').replace('href="privacy.html','href="/privacy.html').replace('href="courier-for','href="/courier-for').replace('href="deliveries.html','href="/deliveries.html').replace('src="prj-logistics-logo.webp','src="/prj-logistics-logo.webp')
s=re.sub(r'(href|src)="(?!https?:|/|#|tel:|mailto:|data:)([^"]+)"',r'\1="/\2"',s)
s=s.replace('.pc span{','.pc a{background:#EEF2EC;border:1px solid #D9DFD6;border-radius:99px;padding:4px 12px;font-weight:600;font-size:.95rem;text-decoration:none}.pc span{')
open(SITE+'404.html','w').write(s)

# ---------------- Industries hub: every sector we deliver for, linking to the detailed pages ----------------
IND=[
 ('Builders merchants and trade','courier-for-builders-merchants.html','Materials, fixings, tools and part-loads from merchants and trade counters straight to site, when the job cannot wait for the next scheduled drop.'),
 ('Film, TV and events','courier-for-film-tv-production.html','Props, kit, costumes and equipment between studios, locations, hire houses and venues, on the production\'s schedule.'),
 ('Print, signage and display',None,'Finished print jobs, banners, signs and exhibition stands from printers to customers and events, on deadline.'),
 ('Offices and professional services','courier-for-business.html','Documents, contracts, IT equipment and office moves, collected and delivered by hand the same day.'),
 ('Engineering and manufacturing',None,'Urgent parts, tooling and spares to production lines, engineers and customers, so a breakdown does not stop the work.'),
 ('Retail, furniture and online sellers',None,'Furniture, large orders and stock between shops, warehouses and customers, loaded and secured with care.'),
]
def ind_body():
    icons={'Builders merchants and trade':'🧱','Film, TV and events':'🎬','Print, signage and display':'🖨️','Offices and professional services':'💼','Engineering and manufacturing':'⚙️','Retail, furniture and online sellers':'🛋️'}
    rows='    <style>.ind{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:22px 0 10px}.ind>div{border:1.5px solid #D9DFD6;border-radius:16px;padding:18px 18px 16px;background:#fff}.ind h3{font-size:1.15rem;margin:6px 0 6px}.ind .ic{width:46px;height:28px;background:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2060%2036%22%3E%3Cg%20fill%3D%22%2377B72B%22%3E%3Cpath%20d%3D%22M0%200h52l8%208H8z%22/%3E%3Cpath%20d%3D%22M12%2014h40l8%208H20z%22%20opacity%3D%22.85%22/%3E%3Cpath%20d%3D%22M24%2028h28l8%208H32z%22%20opacity%3D%22.7%22/%3E%3C/g%3E%3C/svg%3E") no-repeat left center/contain}.ind p{margin:0 0 8px}.ind a{font-weight:700}</style>\n    <h2>Who we deliver for</h2>\n    <div class="ind">\n'
    for name,link,txt in IND:
        more=f'<a href="{link}">Read more &rarr;</a>' if link else ''
        rows+=f'      <div><div class="ic" aria-hidden="true"></div><h3>{H.escape(name)}</h3><p>{H.escape(txt)}</p>{more}</div>\n'
    rows+='    </div>\n'
    return f'''
    <p>We are a small van courier from Reading, and most of our work is for businesses. Every job gets its own van and a clear price before we go: one van, one load, straight to the door, up to 200 miles away. We are not VAT registered, so no VAT is added to the price you agree.</p>
{cta('Not sure if we can help your business?','Tell us what you move and where. We reply with a clear price.')}
{rows}
    <h2>What every industry gets</h2>
    <ul>
      <li><b>A clear price before we go,</b> agreed in writing, with invoice terms for regular customers.</li>
      <li><b>Photo proof of delivery</b> sent by email, and live job status on our <a href="track.html">tracking page</a>.</li>
      <li><b>Goods in transit and public liability insurance.</b> <a href="insurance.html">Read about our insurance</a>.</li>
      <li><b>LWB and SWB vans</b> taking up to approximately 1,100 kg. Our vans have no tail lift, so a forklift, or enough people to unload by hand, is needed at both ends for heavy items.</li>
    </ul>
{cta('Get a price for your next delivery','Send us the collection and delivery address and we will reply with a clear price.')}
'''
page('industries.html','Industries we serve | PRJ Logistics Ltd',
     'Same-day van courier for builders merchants, film and TV, print, offices, engineering and retail across Reading, Berkshire and the South East.',
     'Industries we serve','Same-day van deliveries for the businesses that keep Berkshire and the South East moving.',ind_body(),
     service('Same-day courier for business',['Reading','Wokingham','Bracknell','Slough','Maidenhead','Newbury','Basingstoke'],'Same-day van courier for businesses in many industries, with the price confirmed before collection and no VAT added.'))
