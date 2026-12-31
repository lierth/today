package frame

func drawRectOutline(c *canvas, x0, y0, x1, y1 int, level uint8) {
	c.fillLogical(x0, y0, x1, y0+1, level)
	c.fillLogical(x0, y1-1, x1, y1, level)
	c.fillLogical(x0, y0, x0+1, y1, level)
	c.fillLogical(x1-1, y0, x1, y1, level)
}

func drawMiniCheck(c *canvas, x, y int, done bool) {
	const s = 7
	if done {
		c.fillLogical(x, y, x+s, y+s, 0)
		c.fillLogical(x+2, y+3, x+3, y+5, 0xFF)
		c.fillLogical(x+3, y+4, x+5, y+2, 0xFF)
		return
	}
	drawRectOutline(c, x, y, x+s, y+s, 0)
}
