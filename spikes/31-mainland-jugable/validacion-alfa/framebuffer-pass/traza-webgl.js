(() => {
	const missing = new WeakMap();
	const proto = WebGL2RenderingContext.prototype;
	const getLocation = proto.getUniformLocation;
	proto.getUniformLocation = function (program, name) {
		const location = getLocation.call(this, program, name);
		if (location === null) {
			const names = missing.get(program) ?? new Set();
			names.add(name);
			missing.set(program, names);
			console.info("uniform WebGL sin ubicación", JSON.stringify({ program: program.name, name }));
		}
		return location;
	};

	const print = console.log;
	console.log = function (message, ...args) {
		if (typeof message === "string" && message.includes('Assertion failed: "!m_InsideFramebufferPass"')) {
			const gl = GL.currentContext.GLctx;
			const program = gl.getParameter(gl.CURRENT_PROGRAM);
			const framebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
			const uniforms = [];
			for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); ++i) {
				const { name, size, type } = gl.getActiveUniform(program, i);
				uniforms.push({ name, size, type });
			}
			console.info("WebGL en la aserción", JSON.stringify({
				framebuffer: framebuffer?.name ?? 0,
				viewport: Array.from(gl.getParameter(gl.VIEWPORT)),
				program: program.name,
				missing: [...(missing.get(program) ?? [])],
				uniforms,
				uniformBlocks: gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS),
			}));
		}
		return print.call(this, message, ...args);
	};
})();
