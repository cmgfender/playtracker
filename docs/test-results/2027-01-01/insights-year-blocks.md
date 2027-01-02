# Insights year blocks · 1.3.3

A January block could be too small to press. Enlarging it without moving its neighbour gives both years the same pixels. The strip now reserves space for the remaining blocks and uses the same edge for adjacent blocks. Gaps narrow before the blocks do.

The local SVG geometry check ran the strip renderer with synthetic game histories. With a March start, 21–40 years, all 12 ending months and five widths, 111 of 300 layouts on the old server had a block below five pixels. The #804 revision at 9b5c68a fixed the widths but 94 layouts had overlapping blocks. The follow-up had zero of either. The extended sweep covered 4,320 layouts with all starting and ending months, six lengths up to 50 years, and widths from 300 to 1,000 pixels. None went out of bounds, overlapped or fell below five pixels.

The browser regression includes a fixed 300-pixel strip from December 1995 through January 2025, so it exercises both edges all year.
