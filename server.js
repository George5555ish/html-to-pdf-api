const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');

const app = express();

// Middlewares
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.text({ type: ['text/html', 'text/plain'], limit: '10mb' }));

// Health check
app.get('/health', (req, res) => {
	res.json({ status: 'ok' });
});

let sharedBrowser = null;

async function getBrowserInstance() {
	if (sharedBrowser && sharedBrowser.process() != null) {
		return sharedBrowser;
	}
	sharedBrowser = await puppeteer.launch({
		headless: 'new',
		args: [
			'--no-sandbox',
			'--disable-setuid-sandbox',
			'--font-render-hinting=none',
		],
	});
	sharedBrowser.on('disconnected', () => {
		sharedBrowser = null;
	});
	return sharedBrowser;
}

// POST /pdf accepts either JSON { html, options?, filename?, download?, snapshots? } or raw text/html body
app.post('/pdf', async (req, res) => {
	let html = '';
	let pdfOptions = {};
	let filename = 'document.pdf';
	let download = false;
	let snapshots = null;

	if (typeof req.body === 'string') {
		html = req.body;
	} else if (req.is('application/json')) {
		html = req.body.html || '';
		pdfOptions = req.body.options || {};
		filename = (req.body.filename || 'document') + (req.body.filename?.endsWith('.pdf') ? '' : '.pdf');
		download = Boolean(req.body.download);
		snapshots = req.body.snapshots || null;
	} else {
		return res.status(400).json({ error: 'Unsupported content type. Send JSON with { html } or text/html body.' });
	}

	if (!html || typeof html !== 'string') {
		return res.status(400).json({ error: 'Missing or invalid html content' });
	}

	try {
		// Process snapshots if provided
		if (snapshots && typeof snapshots === 'object') {
			const browser = await getBrowserInstance();
			
			console.log('=== DEBUG: Snapshots object keys ===');
			console.log('Available snapshot keys:', Object.keys(snapshots));
			
			// Find all screenshot-div elements in the HTML
			const screenshotDivRegex = /<div[^>]*class\s*=\s*['"]screenshot-div['"][^>]*>(.*?)<\/div>/gis;
			let match;
			let divCount = 0;
			
			console.log('=== DEBUG: Searching for screenshot-div elements ===');
			console.log('HTML contains "screenshot-div":', html.includes('screenshot-div'));
			console.log('HTML contains "screenshot-div" (case insensitive):', /screenshot-div/i.test(html));
			
			while ((match = screenshotDivRegex.exec(html)) !== null) {
				divCount++;
				const fullDiv = match[0];
				const divContent = match[1].trim();
				
				console.log(`=== DEBUG: Found div #${divCount} ===`);
				console.log('Full div:', fullDiv);
				console.log('Div content:', `"${divContent}"`);
				console.log('Div content length:', divContent.length);
				
				// Look for a matching key in the snapshots object
				let foundMatch = false;
				for (const [query, pages] of Object.entries(snapshots)) {
					// Skip processing for these specific keys
					if (query.toLowerCase().includes('leadership development coach') || 
						query.toLowerCase().includes('business leadership coach') || 
						query.toLowerCase().includes('executive coaching services')) {
						console.log(`Skipping key: "${query}" (excluded)`);
						continue;
					}
					
					console.log(`Checking key: "${query}" against div content: "${divContent}"`);
					console.log(`Includes check: ${divContent.toLowerCase().includes(query.toLowerCase())}`);
					
					if (divContent.toLowerCase().includes(query.toLowerCase()) && pages && typeof pages === 'object' && pages.page1 && pages.page1.snapshot) {
						console.log(`✓ MATCH FOUND! Key "${query}" matches div content "${divContent}"`);
						foundMatch = true;
						
						try {
							const snapshotUrl = pages.page1.snapshot;
							console.log(`Taking screenshot of: ${snapshotUrl}`);
							
							// Take screenshot of the snapshot URL
							const page = await browser.newPage();
							await page.setViewport({ width: 1280, height: 800 });
							
							await page.goto(snapshotUrl, { 
								waitUntil: 'networkidle0',
								timeout: 30000
							});
							
							const screenshotBuffer = await page.screenshot({
								fullPage: true,
								type: 'png'
							});
							
							await page.close();
							
							// Convert to base64
							const base64Image = screenshotBuffer.toString('base64');
							const dataUrl = `data:image/png;base64,${base64Image}`;
							
							// Replace the entire div with the screenshot
							const replacement = `<div class='screenshot-div'><img src="${dataUrl}" alt="Screenshot of ${query}" style="max-width: 100%; height: auto;" /></div>`;
							
							console.log('Replacing div with screenshot...');
							html = html.replace(fullDiv, replacement);
							
							// Break after finding the first match for this div
							break;
							
						} catch (screenshotError) {
							console.error(`Failed to screenshot ${pages.page1.snapshot}:`, screenshotError);
							// Continue with other snapshots even if one fails
						}
					}
				}
				
				if (!foundMatch) {
					console.log(`✗ NO MATCH found for div content: "${divContent}" - removing div`);
					html = html.replace(fullDiv, '');
				}
			}
			
			console.log(`=== DEBUG: Found ${divCount} screenshot-div elements total ===`);
			
			// Fallback: if no divs found, try a simpler approach
			if (divCount === 0) {
				console.log('=== DEBUG: No divs found with regex, trying fallback approach ===');
				console.log('HTML sample (first 1000 chars):', html.substring(0, 1000));
				
				// Try different regex patterns
				const patterns = [
					/<div[^>]*class\s*=\s*['"]screenshot-div['"][^>]*>(.*?)<\/div>/gi,
					/<div[^>]*class\s*=\s*['"]screenshot-div['"][^>]*>(.*?)<\/div>/gi,
					/<div[^>]*class\s*=\s*['"]screenshot-div['"][^>]*>(.*?)<\/div>/gi,
					// More flexible patterns
					/<div[^>]*class\s*=\s*['"]screenshot-div['"][^>]*>/gi,
					/screenshot-div/gi
				];
				
				for (let i = 0; i < patterns.length; i++) {
					const pattern = patterns[i];
					console.log(`Trying pattern ${i + 1}:`, pattern.source);
					
					const matches = html.match(pattern);
					if (matches) {
						console.log(`Pattern ${i + 1} found ${matches.length} matches:`, matches);
						break;
					}
				}
				
				// Also try to find any div with screenshot-div in it
				const allDivs = html.match(/<div[^>]*>/gi);
				if (allDivs) {
					console.log('All divs found:', allDivs.filter(div => div.includes('screenshot')));
				}
			}
		}

		const browser = await getBrowserInstance();
		const page = await browser.newPage();

		// Set a default viewport to ensure consistent rendering
		await page.setViewport({ width: 1280, height: 800 });

		await page.setContent(html, { waitUntil: 'networkidle0' });

		const defaultOptions = {
			format: 'A4',
			printBackground: true,
			margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
		};
		const options = { ...defaultOptions, ...pdfOptions };

		const pdfBuffer = await page.pdf(options);
		await page.close();

		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Length', Buffer.byteLength(pdfBuffer));
		const disposition = download ? 'attachment' : 'inline';
		res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
		return res.status(200).send(pdfBuffer);
	} catch (error) {
		console.error('PDF generation error:', error);
		return res.status(500).json({ error: 'Failed to generate PDF' });
	}
});

// POST /screenshot accepts JSON { url, options?, filename?, download? } and returns PNG screenshot
app.post('/screenshot', async (req, res) => {
	let url = '';
	let screenshotOptions = {};
	let filename = 'screenshot.png';
	let download = false;

	if (req.is('application/json')) {
		url = req.body.url || '';
		screenshotOptions = req.body.options || {};
		filename = (req.body.filename || 'screenshot') + (req.body.filename?.endsWith('.png') ? '' : '.png');
		download = Boolean(req.body.download);
	} else {
		return res.status(400).json({ error: 'Send JSON with { url } in application/json content type.' });
	}

	if (!url || typeof url !== 'string') {
		return res.status(400).json({ error: 'Missing or invalid url' });
	}

	// Validate URL format
	try {
		new URL(url);
	} catch (error) {
		return res.status(400).json({ error: 'Invalid URL format' });
	}

	try {
		const browser = await getBrowserInstance();
		const page = await browser.newPage();

		// Set a default viewport for consistent screenshots
		await page.setViewport({ width: 1280, height: 800 });

		// Navigate to the URL and wait for the page to load
		await page.goto(url, { 
			waitUntil: 'networkidle0',
			timeout: 30000 // 30 second timeout
		});

		const defaultOptions = {
			fullPage: true,
			type: 'png',
			quality: 100
		};
		const options = { ...defaultOptions, ...screenshotOptions };

		const screenshotBuffer = await page.screenshot(options);
		await page.close();

		res.setHeader('Content-Type', 'image/png');
		res.setHeader('Content-Length', Buffer.byteLength(screenshotBuffer));
		const disposition = download ? 'attachment' : 'inline';
		res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
		return res.status(200).send(screenshotBuffer);
	} catch (error) {
		console.error('Screenshot error:', error);
		return res.status(500).json({ error: 'Failed to take screenshot' });
	}
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
	console.log(`HTML-to-PDF server listening on http://localhost:${PORT}`);
});


