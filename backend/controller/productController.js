import fs from "fs";
import imagekit from "../config/imagekit.js";
import db from "../models/index.js";

const { Property, PropertyImage, PropertyAmenity } = db;

const addproperty = async (req, res) => {
    try {
        const { title, location, price, beds, baths, sqft, type, availability, description, amenities, phone, googleMapLink } = req.body;

        const image1 = req.files.image1 && req.files.image1[0];
        const image2 = req.files.image2 && req.files.image2[0];
        const image3 = req.files.image3 && req.files.image3[0];
        const image4 = req.files.image4 && req.files.image4[0];

        const images = [image1, image2, image3, image4].filter((item) => item !== undefined);

        const imageUrls = await Promise.all(
            images.map(async (item) => {
                const result = await imagekit.upload({
                    file: fs.readFileSync(item.path),
                    fileName: item.originalname,
                    folder: "Property",
                });
                fs.unlink(item.path, (err) => {
                    if (err) console.log("Error deleting the file: ", err);
                });
                return result.url;
            })
        );

        const property = await Property.create({
            title,
            location,
            price,
            beds,
            baths,
            sqft,
            type,
            availability,
            description,
            phone,
            googleMapLink: googleMapLink || '',
            status: 'active',
        });

        if (imageUrls.length > 0) {
            await PropertyImage.bulkCreate(
                imageUrls.map((url, index) => ({ propertyId: property.id, url, order: index }))
            );
        }

        if (amenities) {
            const amenitiesArray = Array.isArray(amenities) ? amenities : [amenities];
            await PropertyAmenity.bulkCreate(
                amenitiesArray.map((amenity) => ({ propertyId: property.id, amenity }))
            );
        }

        res.json({ message: "Product added successfully", success: true });
    } catch (error) {
        console.log("Error adding product: ", error);
        res.status(500).json({ message: "Server Error", success: false });
    }
};

const listproperty = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const offset = (page - 1) * limit;

        const where = { status: 'active' };

        const { count, rows: property } = await Property.findAndCountAll({
            where,
            include: [
                { model: PropertyImage, as: 'images', separate: true, order: [['order', 'ASC']] },
                { model: PropertyAmenity, as: 'amenities', separate: true },
            ],
            order: [['created_at', 'DESC']],
            limit,
            offset,
        });

        const totalPages = Math.ceil(count / limit);

        res.json({
            property: property.map((p) => p.toJSON()),
            success: true,
            pagination: {
                currentPage: page,
                totalPages,
                totalProperties: count,
                hasNextPage: page < totalPages,
                hasPreviousPage: page > 1,
                limit
            }
        });
    } catch (error) {
        console.log("Error listing products: ", error);
        res.status(500).json({ message: "Server Error", success: false });
    }
};

const removeproperty = async (req, res) => {
    try {
        const property = await Property.findByPk(req.body.id);
        if (!property) {
            return res.status(404).json({ message: "Property not found", success: false });
        }
        await property.destroy();
        return res.json({ message: "Property removed successfully", success: true });
    } catch (error) {
        console.log("Error removing product: ", error);
        return res.status(500).json({ message: "Server Error", success: false });
    }
};

const updateproperty = async (req, res) => {
    try {
        const { id, title, location, price, beds, baths, sqft, type, availability, description, amenities, phone, googleMapLink } = req.body;

        const property = await Property.findByPk(id);
        if (!property) {
            console.log("Property not found with ID:", id);
            return res.status(404).json({ message: "Property not found", success: false });
        }

        const updateData = {
            title,
            location,
            price,
            beds,
            baths,
            sqft,
            type,
            availability,
            description,
            phone,
            googleMapLink: googleMapLink || '',
        };

        if (req.files && Object.keys(req.files).length > 0) {
            const image1 = req.files.image1 && req.files.image1[0];
            const image2 = req.files.image2 && req.files.image2[0];
            const image3 = req.files.image3 && req.files.image3[0];
            const image4 = req.files.image4 && req.files.image4[0];

            const images = [image1, image2, image3, image4].filter((item) => item !== undefined);

            const imageUrls = await Promise.all(
                images.map(async (item) => {
                    const result = await imagekit.upload({
                        file: fs.readFileSync(item.path),
                        fileName: item.originalname,
                        folder: "Property",
                    });
                    fs.unlink(item.path, (err) => {
                        if (err) console.log("Error deleting the file: ", err);
                    });
                    return result.url;
                })
            );

            if (imageUrls.length > 0) {
                await PropertyImage.destroy({ where: { propertyId: property.id } });
                await PropertyImage.bulkCreate(
                    imageUrls.map((url, index) => ({ propertyId: property.id, url, order: index }))
                );
            }
        }

        if (amenities) {
            const amenitiesArray = Array.isArray(amenities) ? amenities : [amenities];
            await PropertyAmenity.destroy({ where: { propertyId: property.id } });
            await PropertyAmenity.bulkCreate(
                amenitiesArray.map((amenity) => ({ propertyId: property.id, amenity }))
            );
        }

        await property.update(updateData);
        res.json({ message: "Property updated successfully", success: true });
    } catch (error) {
        console.log("Error updating product: ", error);
        res.status(500).json({ message: "Server Error", success: false });
    }
};

const singleproperty = async (req, res) => {
    try {
        const { id } = req.params;
        const property = await Property.findByPk(id, {
            include: [
                { model: PropertyImage, as: 'images', separate: true, order: [['order', 'ASC']] },
                { model: PropertyAmenity, as: 'amenities', separate: true },
            ],
        });
        if (!property) {
            return res.status(404).json({ message: "Property not found", success: false });
        }
        if (property.status && property.status !== 'active') {
            return res.status(404).json({ message: "Property not found", success: false });
        }
        res.json({ property: property.toJSON(), success: true });
    } catch (error) {
        console.log("Error fetching property:", error);
        res.status(500).json({ message: "Server Error", success: false });
    }
};

export { addproperty, listproperty, removeproperty, updateproperty, singleproperty };
